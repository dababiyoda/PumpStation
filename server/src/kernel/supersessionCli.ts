/**
 * One supersession in (`{"headers", "body"}` on stdin), one signed acknowledgment out (stdout).
 * Run by the Kernel's `consequence.propagate` in a network-denied process; the inbox path comes from
 * UNIIMENTE_SUPERSESSION_STATE. A refusal exits non-zero with its reason on stderr and writes nothing.
 */
import { readFileSync } from "node:fs";
import { SupersessionInbox } from "./supersession.js";

const path = process.env["UNIIMENTE_SUPERSESSION_STATE"];
if (!path) {
  process.stderr.write("UNIIMENTE_SUPERSESSION_STATE is required\n");
  process.exit(2);
}
try {
  const msg = JSON.parse(readFileSync(0, "utf8"));
  const ack = new SupersessionInbox(path).receive(msg.headers, msg.body);
  process.stdout.write(JSON.stringify(ack) + "\n");
} catch (err) {
  process.stderr.write(`${(err as Error).name}: ${(err as Error).message}\n`);
  process.exit(1);
}
