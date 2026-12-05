import * as anchor from '@coral-xyz/anchor';
import {
  createMint,
  createAssociatedTokenAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY } from '@solana/web3.js';
import { expect } from 'chai';
import crypto from 'node:crypto';

describe('parallax_cctp_forwarder', () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.ParallaxCctpForwarder;
  const payer = (provider.wallet as anchor.Wallet).payer;

  let usdcMint: PublicKey;
  let stockMint: PublicKey;
  let owner: Keypair;
  let attacker: Keypair;
  let payerUsdcAta: PublicKey;
  let ownerUsdcAta: PublicKey;
  let ownerStockAta: PublicKey;

  before(async () => {
    owner = Keypair.generate();
    attacker = Keypair.generate();

    // Airdrop SOL to test wallets on localnet
    for (const kp of [owner, attacker]) {
      const sig = await provider.connection.requestAirdrop(kp.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL);
      await provider.connection.confirmTransaction(sig);
    }

    usdcMint = await createMint(provider.connection, payer, payer.publicKey, null, 6);
    stockMint = await createMint(provider.connection, payer, payer.publicKey, null, 8);

    payerUsdcAta = await createAssociatedTokenAccount(provider.connection, payer, usdcMint, payer.publicKey);
    ownerUsdcAta = await createAssociatedTokenAccount(provider.connection, payer, usdcMint, owner.publicKey);
    ownerStockAta = await createAssociatedTokenAccount(provider.connection, payer, stockMint, owner.publicKey);

    await mintTo(provider.connection, payer, usdcMint, payerUsdcAta, payer, 1_000_000_000); // 1,000 USDC
  });

  it('registers a cross-chain intent and allows permissionless 100% owner USDC refund', async () => {
    const transferId = Array.from(crypto.randomBytes(32));
    const [intentPda] = PublicKey.findProgramAddressSync(
      [Buffer.from('intent'), Buffer.from(transferId)],
      program.programId
    );
    const [escrowPda] = PublicKey.findProgramAddressSync(
      [Buffer.from('escrow'), Buffer.from(transferId)],
      program.programId
    );

    const amount = new anchor.BN(100_000_000); // 100 USDC (6 decimals)
    const minTokensOut = new anchor.BN(70_000_000); // 0.70 xStock (8 decimals)
    const deadline = new anchor.BN(Math.floor(Date.now() / 1000) + 3600);

    await program.methods
      .registerIntent(transferId, owner.publicKey, amount, minTokensOut, deadline)
      .accounts({
        payer: payer.publicKey,
        usdcMint,
        stockMint,
        payerUsdcAta,
        intent: intentPda,
        escrowUsdc: escrowPda,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .rpc();

    const escrowBefore = await getAccount(provider.connection, escrowPda);
    expect(Number(escrowBefore.amount)).to.equal(100_000_000);

    // Non-owner cannot claim refund
    let rejected = false;
    try {
      await program.methods
        .claimRefund(transferId)
        .accounts({
          owner: attacker.publicKey,
          intent: intentPda,
          escrowUsdc: escrowPda,
          ownerUsdcAta,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([attacker])
        .rpc();
    } catch {
      rejected = true;
    }
    expect(rejected).to.equal(true);

    // Owner recovers 100% of USDC permissionlessly
    await program.methods
      .claimRefund(transferId)
      .accounts({
        owner: owner.publicKey,
        intent: intentPda,
        escrowUsdc: escrowPda,
        ownerUsdcAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([owner])
      .rpc();

    const ownerBal = await getAccount(provider.connection, ownerUsdcAta);
    expect(Number(ownerBal.amount)).to.equal(100_000_000);

    const intentState = await program.account.crossChainIntent.fetch(intentPda);
    expect(intentState.status).to.equal(2); // STATUS_REFUNDED
  });

  it('rejects fill_intent with a non-Jupiter router program', async () => {
    const transferId = Array.from(crypto.randomBytes(32));
    const [intentPda] = PublicKey.findProgramAddressSync(
      [Buffer.from('intent'), Buffer.from(transferId)],
      program.programId
    );
    const [escrowPda] = PublicKey.findProgramAddressSync(
      [Buffer.from('escrow'), Buffer.from(transferId)],
      program.programId
    );

    await program.methods
      .registerIntent(
        transferId,
        owner.publicKey,
        new anchor.BN(50_000_000),
        new anchor.BN(35_000_000),
        new anchor.BN(Math.floor(Date.now() / 1000) + 3600)
      )
      .accounts({
        payer: payer.publicKey,
        usdcMint,
        stockMint,
        payerUsdcAta,
        intent: intentPda,
        escrowUsdc: escrowPda,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .rpc();

    let routerRejected = false;
    try {
      await program.methods
        .fillIntent(transferId, Buffer.from([1, 2, 3, 4]))
        .accounts({
          filler: payer.publicKey,
          intent: intentPda,
          escrowUsdc: escrowPda,
          ownerStockAta,
          jupiterProgram: Keypair.generate().publicKey, // Untrusted router!
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();
    } catch {
      routerRejected = true;
    }
    expect(routerRejected).to.equal(true);
  });
});
