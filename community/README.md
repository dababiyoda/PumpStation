# PumpStation tutorial

> One visitor plays every role here, on port 4317, with its own database. It exists to teach the ideas and to serve as an independent reference model in tests. The multi-user app with real separate accounts is [`neighborhood/`](neighborhood/README.md) on port 4318. The two share no account, balance or record.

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

### A first clean completion

1. Open the FIRE guide. Use example numbers, choose nearby work and optionally allow the tab to count a first direct approval. Decline or withdraw any time. Switching languages preserves the calculator. A reload resets its amounts.
2. As Maya, open Nico’s flower stand, read the terms and accept $65. Record a fictional setup note. No fee, wallet connection or deposit is required to take work.
3. Use **Try as Nico** to review and pay. Switch back to Maya. Wallet now shows $305 available from a $240 starting balance. Move $15 into the savings pocket. The guide with feedback enabled recognizes one completion.
4. Open the paid receipt. The browser verifies the server signature. Export the JSON or run the local Ethereum exercise. Each replay creates a fresh in-memory VM. The token has no market or use outside that VM.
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

The fixtures use relative times at first launch. Nearby alerts apply while the feed or work screen is active. Refresh other screens to see another tab’s actions. Two tabs can simulate different roles. The first accepted update wins, and a stale version must be reviewed again. A new role invalidates the old grant in that tab. Anyone with local access can choose any role. This is deliberately unsuitable for real accounts.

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
- For a stuck agreement, use the expiry action or independent review. Group proposals can be closed after 24 hours. Admission opens one hour before the event and ends four hours after its start. Unused holds then become refundable by the holder. There is no automatic background settlement.
- Stop the process to revoke all in-memory grants. Preserve `community/data/` privately as a unit, including any SQLite sidecars and the issuer key. Never commit it. After shutdown, move the whole directory to a private backup if you want a fresh demo. Restarting without that directory creates a different issuer and new fixtures.
- On integrity failure leave the suspect copy untouched. Restore a known matching database and key together into a separate private copy, compare the pinned fingerprint and latest independent receipt, and reopen. If these are unavailable, keep the old history quarantined. A full rollback to an older, internally valid copy cannot be detected without an independent checkpoint.
- To remove the experiment stop the listener and revert only the community changes. The separate wallet authentication fixes must stay intact.

See [design and limits](DESIGN.md). No production installation, launch, external spending, advertising, trading or contact is authorized.
