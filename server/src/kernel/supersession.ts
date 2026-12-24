/**
 * PumpStation's receiving leg for decision supersessions.
 *
 * Port of the Kernel's `adapters/supersession_inbox.py` (contract `decision-supersession`, wire transport
 * v2). It keeps the same rules: the message must be signed by `kernel` for `pumpstation` with operation
 * `decision.supersede`; the same supersession_id with the same body returns the stored acknowledgment; the
 * same id with a different body is refused; per decision lineage an older revision is acknowledged
 * `stale_ignored` and changes nothing; a second, different message at the same revision is refused.
 *
 * State is PumpStation's own append-only, hash-chained event store (`AppendOnlyEventStore`), event type
 * `reconciliation`, so applying a message is one append. PumpStation owns the funding-proposal dependents
 * (`commitment`): a proposal the revised decision no longer supports is withdrawn, one still supported stays
 * pending the founder, and one already committed or collected is marked for reconciliation, never erased. The
 * simulated allocation (`allocation`) is the fold of those dispositions. Nothing here moves money, creates a
 * financial commitment or grants authority; a message that claims authority is refused.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { AppendOnlyEventStore } from "../domain/eventStore.js";

export const SCHEMA = "uniimente-decision-supersession/1";
export const ACK_SCHEMA = "uniimente-supersession-ack/1";
export const OPERATION = "decision.supersede";
export const ACK_OPERATION = "supersession.ack";
const OWNER = "pumpstation";
const PROTOCOL = "2";
const WIRE_VERSION = "1.1";
const MAX_SKEW_SECONDS = 300;
const DISPOSITIONS = new Set([
  "stands",
  "corrected",
  "withdrawn",
  "cancelled",
  "suspended",
  "held_for_founder",
  "zeroed",
  "pending_founder",
  "reconcile_required",
  "revised",
]);
const ACTOR = {
  actor_id: "spiffe://uniimente.internal/organ/pumpstation",
  actor_class: "agent" as const,
};

export class SupersessionError extends Error {}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Headers = Record<string, string>;
type Result = {
  id: string;
  kind: string;
  disposition: string;
  [k: string]: Json;
};
type Applied = {
  supersession_id: string;
  lineage: string;
  revision: number;
  decision: Record<string, Json>;
  body_digest: string;
  results: Result[];
};

/** Python's json.dumps(obj, sort_keys=True, separators=(",", ":")) for JSON values. */
function pyJson(value: unknown, sep: [string, string] = [",", ":"]): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "string") {
      return JSON.stringify(value).replace(
        /[\u0080-\uffff]/g,
        (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
      );
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value))
    return "[" + value.map((v) => pyJson(v, sep)).join(sep[0]) + "]";
  const keys = Object.keys(value as object).sort();
  return (
    "{" +
    keys
      .map(
        (k) =>
          pyJson(k, sep) +
          sep[1] +
          pyJson((value as Record<string, unknown>)[k], sep),
      )
      .join(sep[0]) +
    "}"
  );
}

const sha = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
export const digest = (obj: unknown) => "sha256:" + sha(pyJson(obj));
export const supersessionId = (
  lineage: string,
  revision: number,
  recipient: string,
) => digest({ lineage, recipient, revision }).slice(0, 39);

/** The pinned bridge transport's signature (adapters/bridge_transport.sign, identity key scope). */
export function sign(
  key: string,
  identity: string,
  timestamp: string,
  nonce: string,
  idem: string,
  body: Buffer,
  values: {
    recipient: string;
    operation: string;
    request_digest: string;
    trace_id: string;
  },
): string {
  const context = [
    PROTOCOL,
    "request",
    identity,
    values.recipient,
    values.operation,
    timestamp,
    nonce,
    idem,
    WIRE_VERSION,
    values.request_digest,
    "",
    values.trace_id,
    sha(body),
    "key-scope:identity",
  ];
  return createHmac("sha256", key)
    .update(pyJson(context, [",", ":"]))
    .digest("hex");
}

function keyFor(identity: string): string {
  return (
    process.env["UNIIMENTE_BRIDGE_KEY_" + identity.toUpperCase()] ?? ""
  ).trim();
}

function verify(headers: Headers, body: Buffer): void {
  const h = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const get = (name: string) => h[name.toLowerCase()] ?? "";
  if (get("X-Key-Scope") !== "identity")
    throw new SupersessionError("an identity-scoped signature is required");
  const key = keyFor("kernel");
  if (!key) throw new SupersessionError("no kernel key configured");
  if (
    get("X-Uniimente-Protocol") !== PROTOCOL ||
    get("X-Service-Identity") !== "kernel" ||
    get("X-Recipient") !== OWNER ||
    get("X-Operation") !== OPERATION ||
    get("X-Direction") !== "request" ||
    get("X-Response-Status") !== "" ||
    get("X-Schema-Version") !== WIRE_VERSION
  ) {
    throw new SupersessionError(
      "sender, recipient, operation or version mismatch",
    );
  }
  const ts = get("X-Timestamp");
  if (
    !/^\d{1,20}$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_SECONDS
  ) {
    throw new SupersessionError("timestamp outside accepted window");
  }
  const expected = Buffer.from(
    sign(key, "kernel", ts, get("X-Nonce"), get("X-Idempotency-Key"), body, {
      recipient: OWNER,
      operation: OPERATION,
      request_digest: get("X-Request-Digest"),
      trace_id: get("X-Trace-Id"),
    }),
  );
  const given = Buffer.from(get("X-Signature"));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new SupersessionError("signature verification failed");
  }
}

export function validate(body: any): void {
  if (!body || typeof body !== "object" || body.schema !== SCHEMA)
    throw new SupersessionError(`this inbox reads ${SCHEMA}`);
  for (const f of ["supersession_id", "lineage", "recipient", "reason"]) {
    if (typeof body[f] !== "string" || !body[f])
      throw new SupersessionError(`${f} must be a non-empty string`);
  }
  if (body.recipient !== OWNER)
    throw new SupersessionError(`addressed to ${body.recipient}`);
  const d = body.decision;
  if (
    !d ||
    typeof d.id !== "string" ||
    typeof d.verdict !== "string" ||
    typeof d.basis_digest !== "string" ||
    !Number.isInteger(d.revision) ||
    d.revision < 1
  )
    throw new SupersessionError("malformed decision");
  if (
    body.supersession_id !== supersessionId(body.lineage, d.revision, OWNER)
  ) {
    throw new SupersessionError(
      "supersession_id is not derived from lineage, revision and recipient",
    );
  }
  if ((body.superseded === null) !== (d.revision === 1))
    throw new SupersessionError("only revision 1 supersedes nothing");
  if (
    !Array.isArray(body.dependents) ||
    !body.dependents.every(
      (x: any) =>
        x &&
        typeof x.id === "string" &&
        typeof x.kind === "string" &&
        DISPOSITIONS.has(x.disposition),
    )
  )
    throw new SupersessionError("malformed dependents");
  if (
    !body.authority ||
    body.authority.authority_created !== false ||
    body.authority.financial_authority !== false
  ) {
    throw new SupersessionError(
      "a supersession creates no authority and no financial authority",
    );
  }
}

/** PumpStation's own rule for funding proposals. */
export function apply(body: any): Result[] {
  return body.dependents.map((dep: any): Result => {
    if (dep.kind !== "commitment")
      throw new SupersessionError(
        `PumpStation does not own ${dep.kind} dependents`,
      );
    const amount = Number.isInteger(dep.amount_cents) ? dep.amount_cents : 0;
    const disposition =
      dep.disposition === "zeroed" ? "withdrawn" : dep.disposition;
    return {
      id: dep.resource ?? dep.id,
      kind: "funding_proposal",
      disposition,
      amount_cents: amount,
      state: dep.state ?? "proposed",
    };
  });
}

export class SupersessionInbox {
  readonly store: AppendOnlyEventStore;
  constructor(path: string) {
    this.store = new AppendOnlyEventStore({ logPath: path });
  }

  applied(): Applied[] {
    return this.store
      .list()
      .filter(
        (e) =>
          e.event_type === "reconciliation" &&
          e.payload["kind"] === "decision.supersession.applied",
      )
      .map((e) => e.payload as unknown as Applied);
  }

  current(lineage: string): Applied | undefined {
    return this.applied()
      .filter((p) => p.lineage === lineage)
      .sort((a, b) => b.revision - a.revision)[0];
  }

  stateDigest(): string {
    return digest(
      this.applied().map((p) => [p.supersession_id, p.body_digest]),
    );
  }

  /** Simulated allocation: the latest disposition of every funding proposal, folded. */
  allocation(): {
    pending_founder_cents: number;
    withdrawn_cents: number;
    reconcile_required_cents: number;
    committed_cents: number;
  } {
    const latest = new Map<string, Result & { revision: number }>();
    for (const p of this.applied()) {
      for (const r of p.results) {
        const prev = latest.get(r.id);
        if (!prev || p.revision > prev.revision)
          latest.set(r.id, { ...r, revision: p.revision });
      }
    }
    const sum = (d: string) =>
      [...latest.values()]
        .filter((r) => r.disposition === d)
        .reduce((a, r) => a + Number(r.amount_cents ?? 0), 0);
    return {
      pending_founder_cents: sum("pending_founder"),
      withdrawn_cents: sum("withdrawn"),
      reconcile_required_cents: sum("reconcile_required"),
      committed_cents: 0,
    };
  }

  receive(
    headers: Headers,
    bodyText: string,
  ): { body: string; headers: Headers } {
    const raw = Buffer.from(bodyText, "utf8");
    verify(headers, raw);
    let body: any;
    try {
      body = JSON.parse(bodyText);
    } catch {
      throw new SupersessionError("body is not JSON");
    }
    validate(body);
    const bodyDigest = digest(body);
    const prior = this.applied().find(
      (p) => p.supersession_id === body.supersession_id,
    );
    if (prior) {
      if (prior.body_digest !== bodyDigest)
        throw new SupersessionError(
          "this supersession_id was applied with a different body",
        );
      return this.ack(body, "duplicate", prior.results, raw);
    }
    const latest = this.current(body.lineage);
    if (latest && body.decision.revision < latest.revision) {
      return this.ack(
        body,
        "stale_ignored",
        [],
        raw,
        `revision ${body.decision.revision} is older than applied revision ${latest.revision}`,
      );
    }
    if (latest && body.decision.revision === latest.revision) {
      throw new SupersessionError(
        "a different message already holds this revision of the lineage",
      );
    }
    const results = apply(body);
    this.store.append({
      event_type: "reconciliation",
      actor: ACTOR,
      correlation_id: body.lineage,
      payload: {
        kind: "decision.supersession.applied",
        supersession_id: body.supersession_id,
        lineage: body.lineage,
        revision: body.decision.revision,
        decision: body.decision,
        body_digest: bodyDigest,
        results,
      },
    });
    return this.ack(body, "applied", results, raw);
  }

  private ack(
    body: any,
    status: string,
    results: Result[],
    raw: Buffer,
    reason = "",
  ): { body: string; headers: Headers } {
    const ack = {
      schema: ACK_SCHEMA,
      supersession_id: body.supersession_id,
      organ: OWNER,
      lineage: body.lineage,
      revision: body.decision.revision,
      status,
      results,
      state_digest: this.stateDigest(),
      request_digest: sha(raw),
      reason,
      authority_created: false,
    };
    const out = Buffer.from(pyJson(ack, [", ", ": "]), "utf8");
    const key = keyFor(OWNER);
    if (!key) throw new SupersessionError("no pumpstation key configured");
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(16).toString("hex");
    const idem = body.supersession_id.slice(7, 39);
    const values = {
      recipient: "kernel",
      operation: ACK_OPERATION,
      request_digest: sha(raw),
      trace_id: body.lineage.slice(0, 64),
    };
    const headers: Headers = {
      "X-Uniimente-Protocol": PROTOCOL,
      "X-Service-Identity": OWNER,
      "X-Recipient": "kernel",
      "X-Timestamp": ts,
      "X-Nonce": nonce,
      "X-Idempotency-Key": idem,
      "X-Schema-Version": WIRE_VERSION,
      "X-Trace-Id": values.trace_id,
      "X-Operation": ACK_OPERATION,
      "X-Request-Digest": values.request_digest,
      "X-Direction": "request",
      "X-Response-Status": "",
      "X-Key-Scope": "identity",
      "X-Signature": sign(key, OWNER, ts, nonce, idem, out, values),
    };
    return { body: out.toString("utf8"), headers };
  }
}
