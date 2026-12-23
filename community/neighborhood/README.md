# PumpStation Neighborhood

The multi-user app. Each person has their own account, device key and session. There is no role picker: reviewer and operator powers exist only when someone with direct access to this machine grants them.

Test money only. Nothing here reaches a bank, a public chain, a real provider or another person's phone.

```sh
npm run community:install     # once, from the repository root
npm run neighborhood          # http://localhost:4318
npm run test:neighborhood     # every engine, API and contract test
npm run test:neighborhood:browser
```

Open the page in two browsers, or one normal and one private window, and sign up as two different people. To make a third account a reviewer: `npm run neighborhood:console -- grant <username> reviewer`.

`community/` on port 4317 is a separate **tutorial**. One visitor plays every role there, with its own database. It shares no account, balance or record with this app.

## One system, three layers

![PumpStation in three layers: what people do, what protects every deal, and the four control points it all stands on](docs/system.svg)

Every activity passes the same twelve protections, and those stand on four control points: eligibility, routing, proof and settlement. The picture is drawn from the code and the register, so a part shows as working only when every requirement behind it has a passing test. `npm run neighborhood:map` redraws it.

Dependencies only point down, and a test enforces it:

- The app reaches the server only through `/api`.
- Modules build on `core/`. `core/` never imports a module or the app.
- Modules that are built and changed together form an area, listed in `system.mjs`. Inside an area, files may share helpers and tables. A module can also be split into a folder with its own name.
- Between areas there are only uppercase services such as `SOCIAL` or `CHAIN`, and hooks.
- A database table is written only by the area that creates it. The few exceptions are listed with reasons in `system.mjs`.
- Banks, payment providers and blockchains are adapters. Nothing above an adapter may depend on which one is in use.

## How it fits together

| Layer | File | Job |
| --- | --- | --- |
| Engine | `core/engine.mjs` | One command, one transaction, one signed log record. Re-reads authority inside the write. Timers, outbox, inbox, audit, contract export. |
| Identity | `core/identity.mjs` | Passkeys or passphrases, enrolled device signatures, shared-phone and recovered modes, organizations with explicit scopes, eligibility that fails closed. |
| Journal | `core/journal.mjs` | Balanced, append-only, integer money. SQLite itself refuses an overdraft, an unbalanced entry or an edit to history. |
| Settlement | `core/settle.mjs` | Holds and obligations. Each obligation has one key, one rail and one effect. |
| Agreement | `core/agreement.mjs` | Versioned terms, consent to one exact digest, evidence, deadlines, disputes, independent review, one appeal. `MACHINE` is the enforced state machine. |
| Feed | `core/feed.mjs` | Newest first, near or remote. No paid placement field exists. Paid posts must carry a complete money box. |
| Product modules | `modules/*.mjs` | Everything else, built only from the layers above. |
| App | `web/` | Plain ES modules. `kit.js` signs every write with a key the browser cannot export. |

## Rules every module follows

1. **One path for money.** Reserve, release and refund through `settle`, or use an agreement. Never move someone else's money with `journal` directly. Only journal kind `pay` counts as earnings.
2. **One path for deals.** If two sides promise something, create an agreement with `A.create` and `terms()`. Consent is always to a digest.
3. **Exclusive deadlines.** Before the deadline the right exists; at or after it, the disclosed consequence applies. Register `ctx.timer` and call `ctx.settleDue(ref)` first, so the clock and the person converge.
4. **Bind what was read.** Any consequential command takes the digest or version the person saw and fails with `STALE` if it changed.
5. **Recheck in the write.** Eligibility, membership, mandate, revocation and pause are read inside the transaction.
6. **Secrets once.** Return them through `ctx.once`; never store or log them. `ctx.emit` carries ids and amounts, never names, messages, addresses or evidence text.
7. **Exits stay open.** Cancel, refund, appeal, export, block, revoke and leave use `scope: 'exit', safe: true`.
8. **Both languages.** Every message has English and Spanish. `need(ok, CODE, en, es, { status })`.
9. **People, agents, devices and organizations are different kinds.** An agent or device acts only through a command that declares `agents: '<capability>'`, and only under a live mandate.
10. **Audits prove it.** Each module adds an `audits` function that returns `[]` when its invariants hold.

## Module shape

```js
export default {
  name: 'thing',
  migrations: [{ id: 'thing-001', sql: `CREATE TABLE ... STRICT;` }],   // never edited after release
  commands: { 'thing.do': { scope: 'work', org: 'sell', agents: 'cap', stepUp: false, safe: false, fields: {...}, run(ctx, input) {} } },
  views: { thing: { who: 'anyone', agents: true, fields: {...}, run(ctx, input) {} } },   // read-only snapshot
  timers: { 'thing.expire'(ctx, ref, timer) {} },          // ctx.timer(ref, kind, at)
  consumers: { topic: async (engine, payload, job) => {} },  // ctx.enqueue(topic, uniqueKey, payload); at-least-once, so be idempotent
  hooks: { 'agreement.closed': (ctx, a, terms, { outcome, paid }) => {} },
  gate(ctx, spec, env) {},                                  // may refuse any command
  audits: [(db, now) => []], pulses: [(engine) => {}], machines: { thing: {} }, start(engine) {},
};
```

Hooks other modules raise: `person.created(who)`, `contact.blocked(a, b)` → truthy refuses, `money.commit(who, asset, amount)` before any new hold or payment (throw to refuse), `agreement.active(a, terms)`, `agreement.submitted(a, terms, evidence)`, `agreement.approving(a, terms)`, `agreement.amended(a, terms, was)`, `agreement.closed(a, terms, { outcome, paid })`, `agreement.reopen(a, terms, role)` → truthy means the hold was taken care of, `feed.published(row)`, `feed.changed(ref, patch)`, `feed.hide(row)` → a reason string hides it, `me.export(person)` → object merged into the export.

Modules may also declare `capabilities: [{ id, version, en, es, status, command, gate, proof }]`. `status` is one of `specified`, `implemented`, `tested`, `simulated`, `verified`, `eligible`, `activated`, `retired`. Nothing here is `activated`, and no module may raise its own status past `simulated`. `gate` names what a live version still needs. `proof` is the test file.

Shared services other modules call:

- `SOCIAL.card(ctx, { from, to, kind, ref, en, es })` puts a deal, challenge, request or pass into two people's conversation. It returns null when one has blocked the other.
- `CHAIN.submit(ctx, { key, ref, contract, fn, args })` records a contract call inside your transaction. `chain.final(op)` is raised only after an independent verifier has seen it. Until then show it as waiting.
- `PROOF.issue(ctx, { to, type, claims, ref })` issues a portable credential to its subject.
- `GROUP.member(db, group, person)` returns a live group membership.

A view module in `web/views/` exports `{ routes, create, you }` and may use `slots.js` (`chatActions`, `cards`, `profileActions`, `profileParts`) or push to the slots `openers`, `offerExtras`, `dealExtras`, `moneyActions`, `moneyPanels`, `deskPanels`. Build DOM with `h()`; never `innerHTML`, never inline `style` attributes in HTML (the content policy blocks them), never an outside URL.
