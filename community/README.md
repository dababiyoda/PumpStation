# PumpStation community sandbox

A bilingual Tampa marketplace for trying a complete economic interaction. Everything runs on one machine. Enter synthetic data only. No asset, account, balance, gig, seat, rating or payout here has real-world value.

## Start from the repository root

Use Node 22.13+ or 24, npm, and a current browser with Web Crypto. Node 22 may warn that SQLite is experimental.

```sh
npm run community:install
npm run community
```

Visit [the feed](http://127.0.0.1:4317/) or [the voluntary FIRE entry](http://127.0.0.1:4317/#learn).
Use the exact loopback host. A different port is supported via `PORT`.
This needs no MongoDB, wallet extension, API key, RPC, cloud service, email address or GPS data.
Do not expose this listener through a tunnel, reverse proxy or public port.

### Independent accounts

Run `node community/server.mjs --accounts --mirror` from the root and open [the private practice app](http://127.0.0.1:4318/). The terminal identifies an operator-only file with separate random codes for Maya, Nico, Lea and Sam. Keep that file private. Give each fictional participant only their own code in the local exercise. Use separate browser profiles. Anyone with operator filesystem access can impersonate all four. These are independent sandbox sessions, with no real identity proof.

- The private server refuses `/demo`. A code selects the principal on the server. Each signed request is bound to a short-lived browser key, token, origin and endpoint. A login code works until restart. Signing out revokes that session. Reloading asks for a code again. Restart rotates codes and ends sessions while preserving obligations in `data/accounts.sqlite`.
- The tutorial on port 4317 has a role switch and uses `data/community.sqlite`. A mode check prevents reopening either journal under the other server mode. Legacy unmarked journals are tutorial-only. Do not copy test keys between them.
- New work and approval deadlines are exclusive. If a deadline passes, the hold stays protected for review. The local server checks at command time, startup and every 15 seconds. Open cases retain work notes and one additional statement per party. Decisions are final in this exercise. Reviewer delays beyond a day are flagged. There is no formal appeal against a final ruling yet.

### Rehearse the handoffs

| Where to start | What to do |
| --- | --- |
| FIRE guide → Wallet | Use Spanish as Maya, estimate $10 in expenses, complete the $65 flower job, have Nico approve it, set aside $15 and share the work category with Lea. Lea verifies it in Wallet and offers a second private job. Revoking the reference leaves the job intact. |
| Deals | Nico chooses a recipient, scope, completion condition, total and time. Send directly or select **Invite by code**. Maya enters the short-lived code, negotiates and accepts. Nico confirms the exact price last. A new revision clears consent. Only a funded deal creates a private job. The earlier optional meeting check-in is separate. |
| Games | Challenge a friend to Pulse, trivia or chess. Try a counteroffer, pause invitations or play through a rematch. For Pulse, add 3, 3 and 1 to finish in three moves. Private games are free. Sponsored chess stays separate. |
| Robots | As Nico, enable Parcel 7 and post a $5 favor. As Maya, claim the sign check and submit a note. In the reverse direction Maya can hire the courier for $8. Keep Nico's original tab open to sign the report. Maya decides whether to pay or dispute. Stop the shift to cancel unclaimed favors without taking away human review rights. |
| Crew | Maya proposes $45 for herself and $35 for Lea. Lea accepts. Nico funds the whole job, approves one share and contests the other. Sam reviews only the contested work. |
| Shared gear | Nico proposes a market cart for the existing two-person group. Nico and Lea each pledge $30. Maya shows the item. Both buyers confirm before release. Either can veto before payment. After payment one member can borrow at a time. The records represent fictional use rights only. |
| Events and Checkout | Offer a pass to a named recipient, have them accept and present it. Try a second admission. A delegated scanner needs the current PIN. Invite a clerk to a capped shift and try a full merchant refund to the original payer. |

Real funds, external delivery, legal title, public asset issuance, autonomous spending, customer contact and live wagers are disabled. Synthetic stake examples exist only inside a test. An NFC-capable browser can try reading an NDEF invitation tag. The manual code route works without camera or NFC. No phone-to-phone hardware claim is made.

### Operator checks

Run these commands from the repository root. Substitute the correct lab name, independently retained issuer pin and observed version. Only an operator with the private local files can pause or resume commitments. First inspect existing holds, resolve any journal mismatch and confirm the current version. A stale command fails.

```sh
node community/operations.mjs
node community/safety.mjs accounts status
node community/safety.mjs accounts pause PIN VERSION
node community/safety.mjs accounts resume PIN NEW_VERSION
node community/chain/bridge.mjs community/data/accounts.sqlite PIN
node community/chain/bridge.mjs community/data/accounts.sqlite PIN PRIOR_VERSION PRIOR_HEAD
```

The day-close command runs a disposable exercise with two operator handles. Its reconciliation scope covers seeded work, crew, savings and checkout. It withholds unsupported results. A pause stops new commitments while preserving evidence, review, cancellations and refunds. Stop the listener to revoke sessions if an account is compromised. Operator access to the machine remains a trust assumption.

The bridge CLI can run against a consistent read-only copy without the issuer key. Preserve its version and head independently. A previous checkpoint is required to detect a valid older journal. A mismatch quarantines the mirror. Pause and investigate, restore a verified copy, then restart. SQLite alone determines money and access. The Ethereum VM rebuilds locked tokens from committed receipts, retires a gifted ticket before issuing its replacement, burns used passes and invalidates refunded ones. It has no public network or separate financial authority.

### A first clean completion in the tutorial

1. Open the FIRE guide. Use example numbers, choose nearby work and optionally allow the tab to count a first direct approval. Decline or withdraw any time. Switching languages preserves the calculator. A reload resets its amounts.
2. As Maya, open Nico’s flower stand, read the terms and accept $65. Record a fictional setup note. No fee, wallet connection or deposit is required to take work.
3. Use **Try as Nico** to review and pay. Switch back to Maya. Wallet now shows $305 available from a $240 starting balance. Move $15 into the savings pocket. The guide with feedback enabled recognizes one completion.
4. Open the paid receipt. The browser verifies the server signature. Export the JSON or run the local Ethereum exercise. A local VM mirrors signed events and rebuilds after restart. The token has no market or use outside that VM.
5. For a separate case, submit a second gig and request review. Switch to Sam, review evidence and record a reasoned decision. Only submitted proof can lead to a payment. An adjudicated payment never counts as a clean direct approval.

### Optional meeting check-in

For a claimed local job, the poster can issue a QR code under **Optional meeting check-in**. The assigned worker can scan with a keyboard scanner or paste the code into their own view. It is bound to the claim, lasts up to five minutes and can be replaced or revoked by the poster. Confirmation never releases funds or blocks work evidence, payment or dispute handling. A shared code cannot establish physical presence.

### A delegated draft

From the repository root, `node community/agent.mjs --grant maya` exercises an isolated grant, and adding `--revoke` withdraws it before use. Add `--local` to stage the fixed $45 market job in an **existing local simulator**. Refresh My gigs as Maya and review it before funding. The CLI requires both existing store files. The operator models both roles in one process. The signer can only submit the exact authorized draft, once, within five minutes, to this issuer. No external AI, network connection or real spending power is involved. As a conservative experiment boundary, grants stop at 00:00 UTC on June 23, 2027. Any extension requires updating the policy record and the implementation together.

### Try other roles

| Route | Exercise | Boundary |
| --- | --- | --- |
| `#feed` and `#work` | Save, search, discuss, publish, take, cancel or dispute a gig. Compare local and remote work. Lea has an unfunded agent draft. | One worker per job. Drafts need an explicit funding action. Agent attribution is simulated. No unattended agent. |
| `#groups` | Join the neighborhood group as Maya. Contribute, chat and propose a payment to Maya. Switch to Nico and Lea and vote. | Snapshot voters exclude the recipient. A strict majority of at least two must approve. One active proposal per group. |
| `#events` | Buy the ten-seat dinner as Maya. Present the QR. Switch to Lea and enter the code with a keyboard scanner or by hand. | One seat per participant. One successful check-in releases the held price. Early cancellation and expired unused passes have refund paths. The code alone is no proof of attendance. |
| `#merchant` | Pay the $6.50 request as Maya. Create a request for another profile. | The named payer authorizes the exact amount once. No payment hardware or tap-to-pay processing. |
| `#games` | Sponsor chess, join free against a disclosed computer or play a second local role. | No player stake. No betting. Computer wins, expiry and draws return the prize to its sponsor. One day per game. Automatic queen promotion. |
| `#wallet` | Inspect signed receipts, balances and a reversible savings pocket. | No bank, custody, cash-out, transfer to an outside wallet or proprietary currency. |
| `#learn` | Choose local, remote, hiring, group, savings or checkout. | The UNIIMENTE and DALEOBANKS relationship is visible. This is a local handoff prototype. No external blog has been changed. |

The fixtures use relative times at first launch. Alerts use foreground polling and synthetic distance. Refresh after closing a modal or editing a field to see changes. A conflicting write requires review of the new version. The first valid update wins. Tutorial switches revoke the previous grant in the tab.

## Verification

```sh
npm run test:community
npm run gate
npm run test:gate
npm run community:report --silent
```

For an additional end-to-end check, run `node --test community/browser.test.mjs` with Chrome installed or `CHROME_BIN` set to your Chromium executable. It starts an isolated in-memory server.

The report command prints a synthetic weekly summary after the first launch. It sends nothing. The separate existing wallet server and its tests still follow the root instructions.

| Evidence | Executable check |
| --- | --- |
| Cross-role signatures, unwanted origins, revoked keys, concurrent claims, proof privacy, one payout and holder-only replay | `test/server.test.mjs` |
| SQLite concurrent writers, duplicate retries, altered state, missing issuer key, restart, receipt checks | `test/store.test.mjs` |
| Frozen terms, late work, human funding, disputes, cancellation, self-dealing, group vote, event holds, refunds and checkout | `test/exchange.test.mjs` and `test/coops.test.mjs` |
| Consent withdrawal, expiry, data minimization, lane matching, savings arithmetic and clean completion counts | `test/learn.test.mjs` and `test/report.test.mjs` |
| Expiring optional meeting code, replacement, replay denial, receipt privacy | `test/handshake.test.mjs` |
| Exact proposal, issuer pin, single use, revocation, cutoff and human funding | `test/agent.test.mjs` |
| Sponsor-funded chess, timeouts, draws and one final payout | `test/games.test.mjs` |
| OpenZeppelin ERC-721, nontransferable lock, one-use consumption, escrow, group snapshot and app parity examples | `chain/lab.test.mjs` |

For offline replay, copy the issuer fingerprint separately from the source Wallet. Export a direct payment receipt or a seat purchase. To replay a used seat include the later check-in receipt from the same issuer. The standalone CLI can replay historical issuance without knowing about a subsequent refund. Never use a replay as current authorization.

```sh
node community/chain/lab.mjs PIN_HEX receipt.json
node community/chain/lab.mjs PIN_HEX purchase.json checkin.json
```

## Recovery

- Revoke an interrupted, still-active grant with `node community/agent.mjs --revoke maya --local`, substituting the original sponsor. If a draft already exists, its signer is spent. Cancel that draft from My gigs. Stop showing a pending meeting code and revoke it. Expired or superseded codes cannot be used.
- An interrupted write commits completely or rolls back. Reload to reconcile before repeating an uncertain action. The client retries a network failure once with the same signed intent and idempotency key. Reusing the key for a different command fails.
- For a stuck agreement, use the expiry action or independent review. Group proposals can be closed after 24 hours. Admission opens one hour before the event and ends four hours after its start. The original buyer receives any refund. No timer approves disputed work.
- Stop the process to revoke all in-memory grants. Preserve `community/data/` privately as a unit, including any SQLite sidecars and the issuer key. Never commit it. After shutdown, move the whole directory to a private backup if you want a fresh demo. Restarting without that directory creates a different issuer and new fixtures.
- On integrity failure leave the suspect copy untouched. Restore a known matching database and key together into a separate private copy, compare the pinned fingerprint and latest independent receipt, and reopen. If these are unavailable, keep the old history quarantined. A full rollback to an older, internally valid copy cannot be detected without an independent checkpoint.
- To remove the experiment stop the listener and revert only the community changes. The separate wallet authentication fixes must stay intact.

See [design and limits](DESIGN.md). No production installation, launch, external spending, advertising, trading or contact is authorized.
