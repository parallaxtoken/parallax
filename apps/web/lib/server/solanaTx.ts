import 'server-only';
import {
  AddressLookupTableAccount,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';

const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

const connection = () => new Connection(process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com', 'confirmed');

/**
 * Adds a plain SOL transfer to the end of an unsigned transaction. Both succeed or neither does,
 * so the seller signs once and never pays a deposit for a swap that failed.
 */
export async function addSolTransfer(
  transactionBase64: string,
  transfer: { from: string; to: string; lamports: bigint },
): Promise<string> {
  const tx = VersionedTransaction.deserialize(Buffer.from(transactionBase64, 'base64'));
  const from = new PublicKey(transfer.from);
  const keys = tx.message.addressTableLookups.map((l) => l.accountKey);
  const infos = keys.length ? await connection().getMultipleAccountsInfo(keys) : [];
  const tables = keys.map((key, i) => {
    const info = infos[i];
    if (!info) throw new Error('Could not read the Solana route. Try again.');
    return new AddressLookupTableAccount({ key, state: AddressLookupTableAccount.deserialize(info.data) });
  });
  const message = TransactionMessage.decompile(tx.message, { addressLookupTableAccounts: tables });
  if (!message.payerKey.equals(from)) throw new Error('The Solana route was built for another wallet.');
  message.instructions.push(
    SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(transfer.to), lamports: transfer.lamports }),
  );
  const bytes = new VersionedTransaction(message.compileToV0Message(tables)).serialize();
  if (bytes.length > 1_232) throw new Error('This Solana route is too large to send in one step. Try another amount.');
  return Buffer.from(bytes).toString('base64');
}

/** Runs a transaction against the live chain without sending it. An unreachable node does not count as a failure. */
export async function solanaSucceeds(transactionBase64: string): Promise<boolean> {
  const tx = VersionedTransaction.deserialize(Buffer.from(transactionBase64, 'base64'));
  const result = await connection()
    .simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true })
    .catch(() => null);
  return !result?.value.err;
}

function tokenAccount(owner: PublicKey, mint: PublicKey, program: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBuffer(), program.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
}

/** Circle mints Solana USDC into a token account, never to the wallet address itself. */
export const solanaUsdcAccount = (owner: string): string => tokenAccount(new PublicKey(owner), USDC_MINT, TOKEN_PROGRAM).toBase58();

/**
 * The buyer's account for a stock token, opened by our delivery wallet when they have none.
 * Safe to repeat: opening one that already exists does nothing. Null until it is confirmed.
 */
export async function openTokenAccount(payerSeed: Uint8Array, owner: string, mint: string): Promise<string | null> {
  const payer = Keypair.fromSeed(payerSeed);
  const conn = connection();
  const mintKey = new PublicKey(mint);
  const ownerKey = new PublicKey(owner);
  const mintInfo = await conn.getAccountInfo(mintKey);
  if (!mintInfo) return null;
  const account = tokenAccount(ownerKey, mintKey, mintInfo.owner);
  if (await conn.getAccountInfo(account)) return account.toBase58();
  const { blockhash } = await conn.getLatestBlockhash();
  const message = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: blockhash,
    instructions: [
      new TransactionInstruction({
        programId: ATA_PROGRAM,
        data: Buffer.from([1]), // CreateIdempotent
        keys: [
          { pubkey: payer.publicKey, isSigner: true, isWritable: true },
          { pubkey: account, isSigner: false, isWritable: true },
          { pubkey: ownerKey, isSigner: false, isWritable: false },
          { pubkey: mintKey, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: mintInfo.owner, isSigner: false, isWritable: false },
        ],
      }),
    ],
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  tx.sign([payer]);
  await conn.sendTransaction(tx);
  for (let i = 0; i < 10; i += 1) {
    await new Promise((done) => setTimeout(done, 1_500));
    if (await conn.getAccountInfo(account)) return account.toBase58();
  }
  return null;
}
