# PumpStation community experiment

**Decision · EXPERIMENT**  
Scope is the standalone community directory, the existing admission register and local tests. No other repository changes are needed to run it.

## Independent accounts and agreements • PS-COMMUNITY-02

**Decision on December 23, 2026 — EXPERIMENT.** Extend the local lab layered on [#24 at 809c5053](https://github.com/dababiyoda/PumpStation/pull/24) while preserving #23 and #16. Only draft engineering with fictional identities, assets and money is authorized. The owner of any graduation decision remains the founder. This document records derived requirements. No private transcript or personal data is needed in the repository.

### Decision and evidence

The target is a first paid task leading to a second willing customer. The weekly measure remains direct approvals, with second-customer rehire as the next test of value. Zero external completions are evidenced here. A successful simulation cannot demonstrate market demand, eligibility, lawful deployment, hardware support, security in production, or increased income.

On #24 the same submitted job paid $65 if approval won the race at the deadline and stayed on hold if expiry came first. Worker cancellation could refund overdue work. Either outcome could depend on process scheduling. The role picker also let one operator approve both sides of a transaction. The cheapest diagnostic was two copies of the same state and three times relative to the deadline. See `test/deadlines.test.mjs` and `test/server.test.mjs`.

**First strengthening pass.** The intent steward requires an ordinary phone workflow, repeat opportunity and a human remedy. The architect keeps the same SQLite transaction for direct work, private deals, individual crew shares, machines and group purchases. The operator keeps tutorial access for demonstrations but isolates its database. Doing nothing leaves a money race. A disabled button alone leaves signed requests unprotected. A conventional signed journal is the minimum viable settlement system. A separate full chain or hosted account service adds cost, key recovery and a second failure boundary. Reconsider those alternatives only when an independent party needs them and the benefit beats the journal. The reversible comparison is journal-only versus a restartable, read-only Ethereum mirror on the same simulated outcomes.

**Second strengthening pass.** The adversarial reviewer challenged impersonation, duplicate callbacks, silent expiry, exposure of other parties' work, conflicting clocks, forged history and signature reuse after a price change. Operator-issued codes stay off HTTP responses and the tutorial cannot read the private store. Signed sessions, exact version checks, actor-scoped retries and exclusive deadlines cover these cases within the lab. Restore a separately pinned journal head before trusting a restored VM. The welfare reviewer requires consent withdrawal without losing earned rights. Share only a dated category, exercise identity and recipient in the reference, preserve work already accepted when a machine stops, pay uncontested shares separately, and retain a review statement. The operator can pause new commitments without suppressing remedies.

**Residual dissent.** The operator still controls provisioning and the issuer. No machine on its own can establish that a job happened. A signed outcome alone cannot prove fairness, an actual encounter, or an independent identity. An exported reference can be copied. Online status can withdraw consent but cannot erase a copy. The financial owner keeps the signed journal authoritative and defers any reliance on the mirror until independent review. The privacy owner must test lost-device handling and independent recovery before a pilot. The support owner must provide an appeal after a final decision and a second reviewer before anyone relies on arbitration. The draft remains in simulation until those objections have test evidence and an authorized disposition.

### Intent, implementation and outstanding work

All paths below are relative to `community/`. Each row maps the December 23 interaction requirements to a local experiment. Active status means the stated follow-up still matters. The repository’s earlier token-promotion concept is superseded. Proprietary currency, coordinated trading, public asset distribution, speculative return promises, real wagering, real payment and production surveillance are outside this experiment.

| Requirement | Local evidence and failure check | Owner and next proof |
| --- | --- | --- |
| PS-LOCAL-ALARM | `test/server.test.mjs` sends 100 independent signed clients to one $75 job. Exactly one claim, one hold, 99 stale writers. `web/app.js` filters foreground alerts by simulated range. | Routing · active. Test opt-in delivery, exclusion, blocking, slower devices, fairness and saturation outside loopback. |
| PS-HANDSHAKE | `lib/deals.mjs`, `test/deals.test.mjs` and `browser.test.mjs`. A private invitation or code, revision digest, worker approval and payer confirmation produce one protected job. An old signature cannot approve an amendment. | Agreements · active. Test physical NFC tags and accessible alternatives on real devices. Peer-to-peer tap, recurring agreements and rental returns remain open. |
| PS-FRIEND-GAME | `lib/challenges.mjs`, `test/challenges.test.mjs` and `browser.test.mjs`. Private challenges, alternate games, refusal, clock expiry, play and rematch. Extra stake fields fail in the app. | Games · active. Test abuse reporting and accessibility. Restricted stake experiments are isolated test data. Poker, sports and real-value play remain deferred. |
| PS-MACHINE-FAVOR | `test/machines.test.mjs` and `browser.test.mjs`. One human-operated fictional courier, two fixed $5 sign checks and a reverse $8 delivery. Scope, key loss and stop are tested. | Device operator · active. Hardware, independent telemetry and real dispatch are unverified. |
| PS-AGENT-WORK | `lib/agent.mjs` and `lib/machines.mjs`. Exact delegated draft and a separate signed catalog with a 30-minute shift, two slots per rolling day and a June 23, 2027 cutoff. No general-purpose spending agent. | Delegation · active. Test many sponsors, aggregate budgets, renewal and revocation at volume. Keep grants closed at cutoff. |
| PS-FIRE-MOBILITY | `browser.test.mjs`, `test/crew.test.mjs`. Spanish lesson, costs, payment, savings, rehire, crew consent, independent resolution of a split and recovery. | Mobility · active. Measure voluntary repeat work and after-cost outcomes, including users with no prior proof. The blog handoff is a local route only. |
| PS-DAO | `test/coops.test.mjs`, `test/assets.test.mjs`. Frozen voters and payee exclusion. A separate unanimous purchase uses restricted pledges, veto and refunds. | Groups · active. Exercise succession, post-purchase exit, member removal and asset loss. |
| PS-RIGHTS | `test/rights.test.mjs` and `chain/lab.test.mjs`. Limited seats, named gift acceptance, competing staff scans, single consumption and original-buyer refunds. | Access · active. Test offline scanner reconciliation, host abuse and membership renewal. |
| PS-ASSET-CREATOR | `lib/assets.mjs`, `test/assets.test.mjs`. A cart, canopy or tools can be purchased with one recorded use right per buyer and exclusive borrowing. | Assets · active. Prove additional creator templates, corrections, lawful ownership and federation before expansion. |
| PS-MERCHANT | `test/rights.test.mjs` and `test-support/commerce-browser.mjs`. Named payer, capped staff duties, merchant-only full refund and revocation. | Commerce · active. Resolve insufficient refund liquidity, partial returns, inventory, conversion, POS hardware and offline use. |
| PS-IMMUNE | `lib/safety.mjs`, `test/deadlines.test.mjs`, `test/operations.test.mjs`. A local version-bound pause survives restart. Divergence suppresses the affected report. | Safety · active. Need selective account quarantine, independent recovery, notice, final appeal and tested incident staffing. |
| PS-PARENT | `lib/reversal.mjs`, `test/reversal.test.mjs` exercise a narrow synthetic decision withdrawal adapted from #22. Settled obligations require reconciliation. The HTTP app cannot receive a parent command. | Integration · needs evidence. Test actual authorized parent fixtures end to end. The Kernel retains sole constitutional ownership. |
| PS-PORTABILITY | `test/references.test.mjs`, `chain/bridge.mjs`, `chain/lab.test.mjs`. A second merchant can verify a reference. Wrong issuer, stale status, replay and rollback are tested. | Evidence · active. Test holder proof on another device, issuer corrections, key rotation and independent revocation service. |
| PS-BUSINESS | `operations.mjs` and `test/operations.test.mjs` close a synthetic day and resume from an independent checkpoint. Unsupported flows withhold results. | Operations · active. Extend reconciliation to every lane, measure full costs and test service reliability. Membership economics, retention and benefits to the surrounding economy remain unproven. |

### Integration and recovery

The intentionally narrow wire fixture follows the decision-reversal behavior in PumpStation #22. No other project is modified. The negative cases in #7 remain research inputs. No investment, asset promotion or production intake path is imported. Only the app journal can settle an obligation. Receipt mirroring can be omitted and cannot authorize work, admission or payment. One local EVM is rebuilt from signed events. It is not a distributed network. The old single-receipt lab remains useful only for historical demonstrations.

**Validation.** Use the commands in [README](README.md#verification). A clean local install on Node 24.24.0, npm 11.21.3 and SQLite 3.54.1 with Chromium 143, solc 0.8.39 and disposable MongoDB 7.0.26 exercised 103 app tests, nine EVM tests, four browser journeys, 39 admission tests and 54 wallet tests. These are local results. The default system Chromium launcher was broken. The working binary was supplied through `CHROME_BIN`. An initial browser sign-out timeout cleared on isolated rerun and the clean suite. The first disposable test copy omitted contracts and docs. Restoring those inputs fixed five path checks. The live treasury proposal remains rejected.

**Migration.** No SQL migration or external write is required. New state is added lazily. Back up the original database and key together before rehearsing. Do not downgrade a store with new holds into old code. To roll back, close the listener, retain the new journal, reconcile outstanding obligations and restore a separate pre-change snapshot with the matching revision and key. Preserve the wallet security stack. Stop the experiment on any unexplained debit, unauthorized role, duplicated entitlement, hidden eligibility change, lost evidence, unbalanced journal or leaked private text. A user may refuse a proposal without losing access to their previous receipts.

**Next test.** Exercise a lost worker device during a funded crew job. Verify that recovery needs independent approval, the revoked session cannot write, the prior obligation survives, and neither a new issuer nor a new grant can be silently substituted. Additional releases require the owner of each row to record any adverse result and the exact repro before increasing scope.

## Original #24 design and evidence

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
| Eligibility | A short-lived P-256 proof-of-possession grant binds host, endpoint, role token and exact request. Domain rules recheck the acting role. | Tutorial roles can be selected freely. Independent accounts use operator-issued codes. Neither proves legal eligibility or human identity. |
| Routing | Plain routes, new postings first, synthetic distance and remote filter. No hidden feed ranking. FIRE consent and the separate completion preference expire in tab storage. | The educational entry shares no calculator values. It is a local experience with no third-party referral callbacks. |
| Agreement | Explicit acceptance of a SHA-256 digest of offer fields and timing. One claim, expiring reservations, review on contested work. | A hash binds terms. It cannot verify that a worker performed the job. |
| Settlement | An integer-cent balance plus pooled, reserved, saved and sponsored balances must always equal the starting supply. The state, idempotency record and signed receipt commit in one SQLite transaction. | No fiat, cryptocurrency, custody or production escrow. A version mismatch requires rereading. |
| Attribution | An Ed25519 issuer signs a salted state commitment, action, role, version, amount when applicable and prior receipt digest. A local verifier can check a receipt with a separately trusted issuer pin. | Receipts omit chat, task details, location and work notes. Recipients can still see identifiers and any attached amount. One issuer can lie or be compromised. |
| Membership vote | Freeze eligible members on proposal, exclude payee, require strict majority and at least two eligible voters. A decisive vote closes the proposal atomically. | This exercises DAO mechanics. No legal entity or actual pooled capital is created. Local roles could collude. |
| Verifiable entitlement | A rebuildable local EVM projects an eligible signed receipt into a locked ERC-721 work credential or event token and can consume the latter once. | Only the simulator can authorize entry. The signed journal survives restart. A historical receipt may still verify after expiry. |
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
