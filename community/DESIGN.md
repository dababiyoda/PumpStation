# PumpStation community experiment

**Decision · EXPERIMENT**  
Scope is the standalone community directory, the existing admission register and local tests. No other repository changes are needed to run it.

## Intent and evidence

INTENT-0030 requires preserving the effect of a founder request. PS-COMMUNITY-01 records the target for this experiment. A person should be able to find a funded local opportunity, understand the undertaking, finish it, verify the outcome and optionally set something aside. An organization should be able to coordinate shared spending and entry under rules its members can inspect. Ordinary use should require no seed phrase or token purchase.

The narrow test is whether two simulated participants can close a job once, with visible terms, evidence, bounded recovery and a verifiable receipt. Failure includes a duplicate award, lost reservation, silent term change, unapproved agent payment, coerced referral or unsupported claim of live settlement. Passing demonstrates software behavior only. Retention, earnings, demand, identity, community benefit and legal readiness have no field evidence here.

### What was already available

- PumpStation main and the wallet review in #16 and #23 supply context, wallet proof and a feature admission gate. A wallet login confers no role or authority in this exercise.
- The separate Labs work and #22 cover simulated capital decisions and supersession. No overlapping event stores are joined, and this branch cannot receive production decisions. Supersession and external consequences remain separate integration work.
- Commodity pieces do the work they already support. Node supplies SQLite, signatures and local HTTP. chess.js checks moves. Lucide and qrcode-generator are local browser dependencies. OpenZeppelin, solc and EthereumJS handle token and VM behavior. No proprietary cryptography is introduced.
- The missing part was a shared set of rules across work, entry, groups and checkout with one auditable path to completion. A new public chain, an oracle network, third-party identity service or hosted payments provider would add authority without helping this experiment.

## Mechanism map

| Need | Primitive and implementation | Evidence and limit |
| --- | --- | --- |
| Eligibility | A short-lived P-256 proof-of-possession grant binds host, endpoint, role token and exact request. Domain rules recheck the acting role. | The local user selects an identity. Anyone with local access can play any role. No real authentication, legal eligibility or independent identity proof. |
| Routing | Plain routes, new postings first, synthetic distance and remote filter. No hidden feed ranking. FIRE consent and the separate completion preference expire in tab storage. | The educational entry shares no calculator values. It is a local experience with no third-party referral callbacks. |
| Agreement | Explicit acceptance of a SHA-256 digest of offer fields and timing. One claim, expiring reservations, review on contested work. | A hash binds terms. It cannot verify that a worker performed the job. |
| Settlement | An integer-cent balance plus pooled, reserved, saved and sponsored balances must always equal the starting supply. The state, idempotency record and signed receipt commit in one SQLite transaction. | No fiat, cryptocurrency, custody or production escrow. A version mismatch requires rereading. |
| Attribution | An Ed25519 issuer signs a salted state commitment, action, role, version, amount when applicable and prior receipt digest. A local verifier can check a receipt with a separately trusted issuer pin. | Receipts omit chat, task details, location and work notes. Recipients can still see identifiers and any attached amount. One issuer can lie or be compromised. |
| Membership vote | Freeze eligible members on proposal, exclude payee, require strict majority and at least two eligible voters. A decisive vote closes the proposal atomically. | This exercises DAO mechanics. No legal entity or actual pooled capital is created. Local roles could collude. |
| Verifiable entitlement | A fresh local EVM replays an eligible signed receipt into a locked ERC-721 work credential or event token and can consume the latter once. | Only the simulator can authorize entry. VM state is discarded. A historical receipt may still verify after expiry. |
| Oversight | An operator can inspect an aggregate report, test invalid commands and recover after interrupted writes. | No background surveillance, immigration status, real addresses, GPS or personal targeting. The report is local and synthetic. |

### Trust and authority

| Actor | May do in simulation | Cannot do through the application |
| --- | --- | --- |
| Poster | Fund or cancel open work and approve submitted work | Claim their own gig or settle a dispute |
| Worker | Claim, submit, request review and export own evidence | Release their own payout |
| Sam | Review disputes and record reasons | Participate in economic activities |
| Draft signer | Sign a single committed proposal bounded to $100, one pending draft per sponsor | Publish, approve, fund, trade or expand a grant |
| Group member | Contribute, propose and vote if eligible | Change a pending electorate or vote for own payout |
| Host | Confirm an active presentation or cancel before admission and start | Reuse a ticket or present for a guest |
| Local issuer | Seal synthetic receipts | Provide public consensus, real-world authority or production settlement |

Only explicit human authorization and the canonical UNIIMENTE Kernel can enable external effects. No adapter accepts a permit or has a live switch. The summary emitted by `community:report` is a candidate input for human review only. Its type is `pumpstation.sandbox.week.v1`. No existing Kernel compatibility is claimed.

### Local event contract

A request encodes the domain tag, exact host, endpoint, grant and data as a JSON array for signing. Write data contains `version`, `key` (operation UUID) and `command`. A verified role comes from the grant. A UUID retry is scoped to a role and the original version and command. Incompatible reuse fails. Repeated reads grant no new rights. Successful writes return a version and a `pumpstation.local.v1` receipt. See `lib/store.mjs` for canonical serialization and `test/server.test.mjs` for independent callers.

The EVM bridge re-verifies receipts in JavaScript. The VM sees synthetic addresses and fixed-size commitments. The escrow and treasury exercises are separate implementations tested in memory. They do not settle the SQLite ledger. The escrow contract lacks the application's timed review path. Chain ID 31337 is a test constraint, never proof of isolation. No signing wallet, public RPC or deployment path exists here.

## Design review

| Alternative | Reason to choose it | Failure or rollback |
| --- | --- | --- |
| Preserve the wallet application alone | Lowest maintenance cost | Cannot test economic outcomes. Leave it independent. |
| Listings and a spreadsheet | Cheap demand discovery | Does not prevent two awards or bind a recovery decision. Keep as a pilot benchmark. |
| Hosted marketplace provider | Could supply operational capabilities beyond this prototype | External contracts, financial exposure and migration. Evaluate separately before any live pilot. |
| Public smart contracts for every action | Shared state and independent execution | Permanence, privacy, oracle and recovery costs. Reject for this experiment. |
| Local ledger with disposable contract exercises | Reproducible tests, no transaction fees, replaceable proof boundary | Single operator, separate models can drift. Stop process and preserve data. Retire the VM path if it yields no additional verifiability. |

**Builder** favors the common receipt and state invariants. **Adversary** objects that the same machine can play both parties. **Operator** favors one local store and repeatable fixtures over a hosted stack. **Beneficiary representative** insists on free access, visible net terms, opt-in education and a dispute path. **Constitutional reviewer** withholds all production authority. These are design perspectives, not external endorsements.

### Strengthening pass 1

A portable proof can reduce repeated verification, yet disclosure can expose worker activity. Strip text and contact data and make export voluntary. A fast local timeline can overbook workers. Allow one active claim and show the reservation clock. Group coordination can become insider extraction. Freeze the electorate and exclude the recipient. A programmatic ticket can create unnecessary crypto friction. Keep admission in ordinary words and make contract replay optional.

### Strengthening pass 2

The stripped receipt still includes amounts and profile identifiers. Keep it synthetic and treat sharing as sensitive. Single-claim limits can lock out a worker. Keep cancellation, evidence submission and reviewer escalation. Frozen votes can deadlock. Require two eligible voters, reject impossible thresholds and allow expiry. An issuer may roll back the database or a host may falsely confirm physical attendance. Preserve separately pinned evidence and prohibit reliance on this demo for admission, payroll or custody. Before a field pilot the security owner must establish independent identities and external recovery evidence. Any unauthorized release, duplicate payment, involuntary tracking or unbalanced state stops the experiment. The unresolved objection is whether independent verification justifies additional user effort. Keep the ledger-only path as the comparison.

## Operating loop

The primary weekly measure is directly approved completions, with unique earners, funded listings, claims, median time to claim, disputed work and reviewed payments shown separately. A click, a job post and a game win never count as completed work. Report the funded denominator even when no one claims. A missing median stays null. Fixture data cannot establish market traction.

The educational path moves from learning through voluntary participation to work, saving, repeat service and optional group or merchant activity. It does not promise wealth or require a purchase. No contact list, cold outreach, rankings based on financial need or referral commissions. Test the benefit to both workers and merchants before expanding. Measure worker take-home after costs, repeat demand, disputes, merchant time saved and operating cost per clean completion with consent in a separately approved trial.

The product owner compares two experiences using the same synthetic jobs, one with a guide and one direct. The trust operator tests disputes and stale claims. Engineering runs the checks on every change. The founder reviews failures and decides whether to continue. Repeat earnings, service catalogs, broader commerce, NFC, high-volume agent mandates, independent attestations, private credentials, interoperability, actual payments and jurisdiction-specific game features remain future work. Each needs its own evidence and authorization. Coordinated trading and speculative promotion are excluded.

### References

- [NIST SP 800-207, Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final)
- [ERC-721](https://eips.ethereum.org/EIPS/eip-721) and [OpenZeppelin ERC-721](https://docs.openzeppelin.com/contracts/5.x/api/token/erc721)
- [CFPB emergency savings guide](https://www.consumerfinance.gov/an-essential-guide-to-building-an-emergency-fund/)
