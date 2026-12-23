# PumpStation

UNIIMENTE's security-first Web3 wealth institution. Every memecoin, NFT, DAO,
DeFi, wallet, smart-contract and agent feature must serve an explicit
protection, coordination, ownership, proof or settlement function.

> **Maximum lawful aggression, minimum trust assumptions, complete attribution
> and bounded consequences.**

Security is not an audit performed before launch here. It is the admission
criterion for every feature, enforced by code in CI.

## Try the community app

Run from the repository root with Node 22.13+ or 24 and npm.

```sh
npm run community:install
npm run community
```

Open [the Tampa feed](http://127.0.0.1:4317/) or [the English and Spanish FIRE guide](http://127.0.0.1:4317/#learn).
Claim the flower stand job as Maya, submit a work note and switch to Nico to approve.
Switch back to Maya and open the paid receipt in Wallet to replay it in a local Ethereum VM.
Run `npm run test:community` for the application and contract tests.

For separate sessions, run `node community/server.mjs --accounts --mirror` and open [private practice](http://127.0.0.1:4318/). Read the operator instructions in [community/README.md](community/README.md#independent-accounts).
Try a private agreement, a friend challenge or a simulated courier request. Use separate profiles and one code per participant.

**This is a local simulation.** Use fictional data. Only the tutorial offers a role picker.
All funds and actors are synthetic. Nothing is transmitted to a chain, blog or payment service.
Wallet login below runs separately and grants no rights in the community simulation.
Read [the walkthrough, limits and recovery procedure](community/README.md)
and [the decision record](community/DESIGN.md).

## Status

The sandbox implements funded work, group decisions, event entry, payment requests,
sponsored chess, a voluntary savings guide and signed records. Separate contracts
exercise escrow, voting, nontransferable credentials and ticket use in memory.
The admission gate still refuses the live treasury proposal. No production
payout, automated investment, gambling or external authority is enabled.

## The admission gate

Every feature is a record in `governance/feature-control-matrix.json` declaring
what authority and financial exposure it creates, which named threats it
mitigates, which it introduces, its worst case in dollars, and how it is
recovered. `governance/admission.js` enforces the founder's termination trigger:

> Reject any feature that expands authority or financial exposure without a
> measurable security benefit, bounded failure radius and tested recovery path.

```bash
npm run gate     # evaluate the matrix
npm test         # gate + rule tests + wallet auth security tests
```

Eleven rules, each one clause of that sentence or a guarantee it depends on.
There is no score, no weighting and no override flag — a gate with an override
is a suggestion. A test asserts that adding `approved_by_founder: true` to a
failing feature does not admit it.

A `PROPOSED` feature that fails is reported but does not fail the build: the
gate is telling its author what must exist before it may ship. An `ADMITTED`
or `DEPLOYED` feature that fails, or any status the contract does not define,
exits non-zero.

Current state — `treasury-multisig` is refused on four rules, and that is the
gate working:

```
ADMIT   wallet-connect          [ADMITTED]
ADMIT   community-simulation    [ADMITTED]
ADMIT   local-draft-delegation  [ADMITTED]
ADMIT   local-contract-replay   [ADMITTED]
ADMIT   shared-challenge-store  [PROPOSED]
REJECT  treasury-multisig       [PROPOSED]
        ✗ R2  blast_radius.bounded is not true
        ✗ R3  recovery procedure has never been exercised
        ✗ R4  role 'treasury-agent' has no finite spending_ceiling_usd
        ✗ R7  expands financial exposure with a null max_at_risk_usd
```

The gate reads what a record declares. It cannot tell that a declaration is
false, and it does not look for features nobody registered. Reviewers do.

## Wallet authentication

The previous implementation verified signatures over a module-level constant:

```js
const CONNECT_MESSAGE = 'Connect PumpStation';
const recovered = ethers.verifyMessage(CONNECT_MESSAGE, signature);
```

That proves a wallet signed those words at some point in its life — not that it
is connecting now, to this site, with its holder's knowledge. Any signature over
that string, from any source, authenticated as that wallet permanently. It was a
complete authentication bypass rather than a weakness.

It is now an EIP-4361 challenge/response (`server/auth/siwe.js`) with four
binding properties: a **single-use nonce** consumed on first attempt, a
**five-minute expiry**, **domain binding** so the signature is worthless
elsewhere, and **address binding** so a challenge verifies for no other wallet.
The server rebuilds the signed message from its own stored challenge and never
verifies a client-supplied string.

The original file is preserved at `server/superseded/index.static-message.js`.
The bug is preserved as a permanent regression test.

The client carries no third-party scripts. React, ReactDOM, Babel and ethers
were being loaded from two CDNs with no Subresource Integrity onto a page that
triggers wallet signature prompts — the exact wallet-drainer path. None were
necessary; MetaMask's injected provider does all of it. The CSP is now
`script-src 'self'`. The page shows the exact message and its plain-English
limits, and opens the wallet only when the user chooses "Sign this message".

## Layout

```
governance/
  admission.js                  the gate: 11 rules, no overrides
  feature-control-matrix.json   every feature and its threat-to-control record
  check.js                      CI entry point
  test/                         rule tests, mostly attempts to sneak a feature through
contracts/
  feature-control-matrix.schema.json    record shape (rules live in the gate)
server/
  auth/siwe.js                  challenge, bind, verify, consume
  config.js                     refuses a binding that cannot be right
  users.js                      one record per wallet
  middleware/rate-limit.js      bounded fixed-window limiter
  superseded/                   preserved prior implementations
  test/                         real keys, real signatures, a running server
client/                         no third-party scripts
docs/RECOVERY.md                per-feature recovery procedures
```

## Development

```bash
npm install                     # installs server deps too
cd server && cp .env.example .env
npm run dev
```

`ALLOWED_ORIGINS` is empty by default: only the site's own origin (`AUTH_URI`)
may call the API. The previous `cors()` call allowed any origin.

The database test runs when `MONGODB_TEST_URI` is set, as it is in CI. It deletes
the `users` collection of the database that URI names.

## What a login proves

Control of one wallet key, once, on this site. Nothing more:

| Question | Answered here? |
|---|---|
| Did the holder of this key sign for this site in the last five minutes? | Yes |
| Is the caller a known participant of the institution? | No |
| May the caller do some operation? | No: no session, token or role is issued |
| May the caller move money? | No: no such path exists |
| Does the caller hold founder or UNIIMENTE authority? | No: only the Kernel decides that |

Smart-contract wallets (EIP-1271) cannot log in: only key-holding accounts are
verified.

## What "secure" means here

It does not mean any token will rise, or that nobody loses money. Market risk
remains. It means: no hidden authority; no unrestricted keys; no unilateral
treasury movement; no agent self-authorization; bounded financial blast radius;
attributable decisions; and tested recovery.
