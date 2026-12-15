import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  SupersessionInbox,
  supersessionId,
  sign,
  SCHEMA,
  OPERATION,
} from "../src/kernel/supersession.js";

const KERNEL = randomBytes(32).toString("hex");
process.env["UNIIMENTE_BRIDGE_KEY_KERNEL"] = KERNEL;
process.env["UNIIMENTE_BRIDGE_KEY_PUMPSTATION"] =
  randomBytes(32).toString("hex");
const LINEAGE = "pilot:000000000001";

function body(
  rev: number,
  disposition = "withdrawn",
  extra: Record<string, unknown> = {},
) {
  return {
    schema: SCHEMA,
    supersession_id: supersessionId(LINEAGE, rev, "pumpstation"),
    lineage: LINEAGE,
    recipient: "pumpstation",
    reason: "basis changed",
    decision: {
      id: `d${rev}`,
      verdict: "WALK_AWAY",
      basis_digest: "sha256:00",
      revision: rev,
    },
    superseded:
      rev === 1 ? null : { id: `d${rev - 1}`, verdict: "CONDITIONAL" },
    dependents: [
      { id: "c1", kind: "commitment", disposition, amount_cents: 50000 },
    ],
    provenance: { mission_id: "m" },
    authority: { authority_created: false, financial_authority: false },
    ...extra,
  };
}

function signed(b: object, key = KERNEL) {
  const text = JSON.stringify(b);
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("hex");
  const idem = (b as any).supersession_id.slice(7, 39);
  const values = {
    recipient: "pumpstation",
    operation: OPERATION,
    request_digest: "",
    trace_id: LINEAGE,
  };
  const headers = {
    "X-Uniimente-Protocol": "2",
    "X-Service-Identity": "kernel",
    "X-Recipient": "pumpstation",
    "X-Timestamp": ts,
    "X-Nonce": nonce,
    "X-Idempotency-Key": idem,
    "X-Schema-Version": "1.1",
    "X-Trace-Id": LINEAGE,
    "X-Operation": OPERATION,
    "X-Request-Digest": "",
    "X-Direction": "request",
    "X-Response-Status": "",
    "X-Key-Scope": "identity",
    "X-Signature": sign(
      key,
      "kernel",
      ts,
      nonce,
      idem,
      Buffer.from(text),
      values,
    ),
  };
  return { headers, text };
}

const inbox = () =>
  new SupersessionInbox(
    join(mkdtempSync(join(tmpdir(), "ps-sup-")), "inbox.jsonl"),
  );
const status = (r: { body: string }) => JSON.parse(r.body).status;

test("a reversed decision withdraws the unexecuted funding proposal, once", () => {
  const ib = inbox();
  const m = signed(body(2));
  assert.equal(status(ib.receive(m.headers, m.text)), "applied");
  assert.equal(status(ib.receive(m.headers, m.text)), "duplicate");
  assert.equal(ib.applied().length, 1);
  assert.deepEqual(ib.allocation(), {
    pending_founder_cents: 0,
    withdrawn_cents: 50000,
    reconcile_required_cents: 0,
    committed_cents: 0,
  });
});

test("an older revision changes nothing; a conflicting body at the same id is refused", () => {
  const ib = inbox();
  const m = signed(body(2));
  ib.receive(m.headers, m.text);
  const old = signed(body(1, "pending_founder"));
  assert.equal(status(ib.receive(old.headers, old.text)), "stale_ignored");
  const c = signed(body(2, "stands"));
  assert.throws(() => ib.receive(c.headers, c.text), /different body/);
  assert.equal(ib.allocation().withdrawn_cents, 50000);
});

test("an executed commitment is marked for reconciliation, never erased", () => {
  const ib = inbox();
  const m = signed(body(2, "reconcile_required"));
  ib.receive(m.headers, m.text);
  assert.equal(ib.allocation().reconcile_required_cents, 50000);
  assert.equal(ib.allocation().committed_cents, 0);
});

test("tampered, mis-keyed and authority-claiming messages are refused without a write", () => {
  const ib = inbox();
  const m = signed(body(2));
  assert.throws(
    () => ib.receive(m.headers, m.text.replace("50000", "50001")),
    /signature/,
  );
  const k = signed(body(2), randomBytes(32).toString("hex"));
  assert.throws(() => ib.receive(k.headers, k.text), /signature/);
  const a = signed(
    body(2, "withdrawn", {
      authority: { authority_created: true, financial_authority: false },
    }),
  );
  assert.throws(() => ib.receive(a.headers, a.text), /no authority/);
  const w = signed({
    ...body(2),
    dependents: [{ id: "x", kind: "draft", disposition: "withdrawn" }],
  });
  assert.throws(() => ib.receive(w.headers, w.text), /does not own/);
  assert.equal(ib.applied().length, 0);
});
