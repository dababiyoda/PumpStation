# PumpStation recovery procedures

Every feature in `governance/feature-control-matrix.json` names a recovery
procedure here and whether it has actually been exercised. A procedure that has
never been run is recorded as `tested: false`, and the admission gate refuses
any consequential feature in that state.

> Secure does not mean nothing ever fails. It means failures have bounded
> impact, detection is fast, evidence survives, affected actions stop
> automatically, participants are warned, recovery authority is predefined,
> restitution is possible, and restart requires verified correction.

---

## wallet-connect

**What can fail**

| Failure | Detection | Bounded by |
|---|---|---|
| Challenge store exhausted | `503` with code `capacity` on `/api/auth/challenge` | `DEFAULT_MAX_PENDING` (10 000 pending) |
| Challenge flooding from one source | `429` with `RateLimit-*` headers | 10 challenges/min/IP |
| Signature grinding | `429`, and each nonce dies on first attempt | 20 verifications/min/IP |
| Private key of a user compromised | Not detectable by this service | The user's own wallet; this service holds no keys |
| All 10 000 challenge slots held by many addresses (about 200 IPv4 addresses or IPv6 /56 networks at the limit; one holder of an IPv6 /48 has enough) | `503 capacity` for everyone | Clears within 5 minutes of the flood ending; block sources at the proxy |
| Every user behind a proxy limited together | `429` for unrelated users | `TRUST_PROXY_HOPS` set to the real number of proxies |
| Process restart | Pending challenges lost | Users re-request; challenges are 5 minutes old at most |

**Blast radius.** No session, token or role is issued. Full compromise of this
endpoint lets an attacker read or write the email on a wallet's record. No key material, no signing authority and
no treasury path exists from this feature. Maximum financial loss is $0.

**Recovery steps**

1. **Stop the bleeding.** Set `ALLOWED_ORIGINS=` (empty) and restart to
   deny all cross-origin traffic while investigating. The site's own origin
   keeps working. To stop all logins, stop the process.
2. **Invalidate every pending challenge.** Restart the process. The nonce store
   is in memory, so this is complete and immediate — no challenge survives a
   restart, by design.
3. **Confirm the invalidation.** `GET /api/health` returns 200 (503 means
   the database is down); any
   previously issued nonce now fails with `unknown_or_expired_nonce`.
4. **Check for authentication bypass.** Compare the commit being served with the
   reviewed one, then run `cd server && npm test` on that commit. The suite tests
   the checkout, not the live process. On the live site, log in with a throwaway
   wallet and send the same request again: the second must return 401.
5. **Reduce the window.** If grinding continues, lower `ttlMs` on the
   `NonceStore` and the `max` on both limiters, then restart.
6. **Restart requires verified correction.** Do not restore `ALLOWED_ORIGINS`
   until step 4 passes on the exact commit being served.

**Exercised**

`server/test/siwe.test.js` runs on every `npm test`. They exercise
steps 2 and 4 directly: nonce invalidation (`a valid signature cannot be
replayed`, `a failed attempt consumes the nonce`), expiry
(`an expired challenge is rejected`), and the authentication-bypass check
(`REGRESSION: rejects a signature over the old static connect message`).

`server/test/http.test.js` runs the server over HTTP: step 1 (own origin works
with an empty `ALLOWED_ORIGINS`, other origins are refused), replay, malformed
requests and rate limits.

Last exercised: 2026-12-23, in a test container. No deployment exists.

**Not exercised**

Steps 2 and 3 across a real restart, and step 5.

**Records written before this fix**

The earlier server accepted a replayed signature, so an email it stored was never
tied to a wallet holder. Do not use those emails as proof of identity or for
account recovery. A returning wallet keeps its one record, and its address is
rewritten in lowercase at the next login. If a wallet already has two records,
the lowercase one is used and the other is left for a person to review.

**Rollback**

Do not roll back to a commit before this fix: that restores the bypass. Stop the
service instead, or roll forward. The stored records need no down-migration.

---

## shared-challenge-store

Not designed. No procedure exists, and the matrix records `tested: false`.

---

## treasury-multisig

Not designed. No procedure exists, and the matrix records `tested: false`. The
gate refuses this feature today on four separate rules; the recovery procedure
is one of them and must be written and exercised before any real-value
deployment.

Required before this section can be written:

- signer-loss procedure (M-of-N with one, two, then M−1 signers unavailable);
- key-rotation procedure with the treasury live;
- timelock-cancellation procedure for a queued but unwanted transfer;
- restitution source and its authorization path;
- the exact condition under which the treasury is frozen permanently.
