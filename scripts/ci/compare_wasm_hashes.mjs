// Compares Wasm hashes built by CI with the hashes recorded in .deployments/*.json.
// Prints a Markdown table. Informational: a live contract built from older code shows "differs".
import { readFileSync } from "node:fs";

const sums = Object.fromEntries(
  readFileSync(process.argv[2], "utf8")
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .map(([hash, file]) => [file.replace(/^\*/, "").replace(/\.wasm$/, ""), hash]),
);
const names = {
  parallaxRouter: "parallax_router",
  parallaxCctpEntry: "parallax_cctp_entry",
  parallaxBook: "parallax_book",
  wrapperRegistry: "parallax_registry",
  parallaxOracle: "parallax_oracle",
  parallaxAgentVault: "parallax_agent_vault",
  parallaxAgentPolicy: "parallax_agent_policy",
  parallaxBatchRouter: "parallax_batch_router",
  parallaxDepositRouter: "parallax_deposit_router",
  parallaxXlmReceiver: "parallax_xlm_receiver",
};
const rows = [];
for (const network of ["mainnet", "testnet"]) {
  let d;
  try {
    d = JSON.parse(readFileSync(`.deployments/${network}.json`, "utf8"));
  } catch {
    continue;
  }
  for (const [key, c] of Object.entries(d.contracts ?? {})) {
    if (!c || typeof c !== "object" || !c.contractId || !c.wasmHash) continue;
    const built = sums[names[key]];
    const state = !built ? "not built" : built === c.wasmHash ? "matches this commit" : "differs (deployed from other code)";
    rows.push(`| ${network} | ${key} | \`${c.contractId.slice(0, 8)}…\` | \`${c.wasmHash.slice(0, 12)}…\` | ${state} |`);
  }
}
console.log("\n### Deployed contracts vs this build\n");
console.log("| Network | Contract | Id | Deployed Wasm | This commit |\n|---|---|---|---|---|");
console.log(rows.join("\n") || "| – | – | – | – | – |");
