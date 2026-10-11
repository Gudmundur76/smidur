/** Phase 64: generate unused beta invite codes and print them. Usage: tsx scripts/make-beta-codes.mts [count] [label] */
import { generateBetaCodes } from "../server/betaSignup";
const count = Number(process.argv[2] ?? "5");
const label = process.argv[3];
const codes = await generateBetaCodes(count, label);
console.log("Nýir inngangskóðar (ónotuð):");
for (const code of codes) console.log(" ", code);
process.exit(0);
