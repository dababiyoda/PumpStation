# Kernel Integration Reconciliation (`#15` + `#22` onto `main@fe6e6d59`)

**Status:** Draft PR — **simulation / testnet dry-run only** (`external_effects_enabled: false`, `authority_created: false`, `financial_authority: false`, `committed_cents: 0`).

## Provenance (Zero Deletion)

This branch reconciles the Kernel contract adapter and decision-supersession withdrawal leg onto `main` (`fe6e6d59`) **without closing, rewriting, or deleting** either source PR or any existing `main` file (`LICENSE`, `package.json`, `server/package.json`, `governance/check.js`, `governance/admission.js`, `governance/feature-control-matrix.json`, `community/`, `server/index.js`, `server/config.js`, `server/auth/`, `server/test/*.test.js` are all preserved intact):

- **From PR `#15` (`76005a7a910b473c86f11ca152a7009d1746a60b`, stacked on `#7 -> #13 -> #14 -> #15`):**
  - `kernel/kernel-contract-lock.json`
  - `kernel/pumpstation-organ-manifest.json`
  - `governance/deliberations/ps-adr-0004.json`
  - `server/src/config.ts`
  - `server/src/app.ts` (mounted `createKernelRouter` at `/api/v1/kernel` behind `requireIdentity`, updated `/api/v1/status` `kernel_connection` to `"adapter_disconnected_deny_all"`)
  - `server/src/domain/{antiManipulation,errors,eventStore,hash,identity,institution,model,semanticFirewall}.ts`
  - `server/src/kernel/{adapter,contracts,gateway,router}.ts` (Express 4 async error forwarding added in `router.ts`)
  - `server/test/{helpers,kernel-adapter,kernel-api,kernel-governance}.test.ts`
- **From PR `#22` (`ea588aa47785de0b0be54ccfec0b13ec837cef6`, based on `#15@76005a7a`):**
  - `server/src/kernel/supersession.ts`
  - `server/src/kernel/supersessionCli.ts`
  - `server/test/kernel-supersession.test.ts`

## Prettier Fix on the 6 Untouched `#15` Files

Per `#22#issuecomment-7745866431`, `prettier --check` previously failed on 6 untouched `#15` files. All 6 files (and the rest of the reconciled `.ts` files) are formatted with Prettier on this branch:
- `server/src/kernel/contracts.ts`
- `server/src/kernel/gateway.ts`
- `server/src/kernel/router.ts`
- `server/test/kernel-adapter.test.ts`
- `server/test/kernel-api.test.ts`
- `server/test/kernel-governance.test.ts`

## Fixes Applied During Reconciliation

In addition to formatting the 6 files above, reconciling `#15` revealed and fixed five real defects that prevented `#15` from passing `typecheck` and tests:
1. `kernel/kernel-contract-lock.json`: `policy/engine.py` blob SHA was truncated to 39 chars (`587b45b44ff1ba20a6f9245c23f53a7b85c4dc1`) — restored the real 40-char git blob SHA verified identically at both `3d9b5779` and `8b465cb9` (`587b45b44ff1ba20a6f9245c23f53a7b85c4dc1e`).
2. `server/src/kernel/contracts.ts`: `repositoryRootCandidates()` checked 4–5 levels up instead of 3 (`resolve(directory, "../../..")`), so it could not find `kernel/kernel-contract-lock.json`.
3. `server/src/kernel/router.ts`: `institution.getPromotion()` returns `StagePromotionPacket[]` (versions array) — now selects `versions.at(-1)` and fails closed with `404` if empty; also wrapped both `async` POST handlers in `try/catch -> next(error)` for Express 4 compatibility.
4. `server/src/kernel/adapter.ts`: widened `this.#manifest.legal_principal as string === "UNIIMENTE"` so the defensive runtime check stays intact under strict TypeScript (`TS2367`).
5. `server/test/kernel-adapter.test.ts`: imported `type KernelGateway` from `../src/kernel/gateway.js` instead of `../src/kernel/contracts.js` (`TS2305`).
6. `server/src/kernel/contracts.ts`: `recovery_behavior` required every value (including `default_mode`) to equal `"deny"`, rejecting the manifest's `"default_mode": "fail_closed"` — tightened to a `.strict()` object requiring `default_mode: "fail_closed"` and every failure condition (`missing_kernel`, `contract_lock_mismatch`, `unregistered_identity`, `expired_or_revoked_grant`, `unknown_legal_principal`) strictly `"deny"`.

## License Note (For Founder Review)

`origin/main` has a pre-existing license mismatch: `LICENSE` contains GNU General Public License v3 (`GPL-3.0`) text (since initial commit `ba5798d`), while `package.json` and `server/package.json` both declare `"license": "MIT"`. PR `#15`'s replacement `package.json` declared `GPL-3.0-only`. PR `#29` preserves all three files (`LICENSE`, `package.json`, and `server/package.json`) verbatim without modifying any of them; flagged for founder/legal reconciliation before final merge (especially if pulling additional `#15` files beyond the Kernel adapter/supersession modules).

## Kernel Contract Pin Audit (Truthful — Pin NOT Falsified)

`kernel/kernel-contract-lock.json` retains its exact reviewed pin `uniimente-kernel@3d9b5779a7093d6ddd07f225c8329ead6d0c6393` (which **IS** an ancestor of `claude/greg-full-machine-completion-whgiee@8b465cb94be346c311d663c0dc7ebf5461a9ea81`). It is **not** bumped silently because 6 of 12 pinned files changed blob SHA between `3d9b5779` and `8b465cb9` and require an explicit lock-version review:

| Path | Status | `3d9b5779` | `8b465cb9` |
|---|---|---|---|
| `contracts/capability-grant.schema.json` | SAME | `8edff30c` | `8edff30c` |
| `contracts/evidence.schema.json` | SAME | `0d260275` | `0d260275` |
| `authority/reserved-matters.yaml` | SAME | `f253ad78` | `f253ad78` |
| `identity/service-identities.yaml` | SAME | `8077b65a` | `8077b65a` |
| `policy/engine.py` | SAME | `587b45b4` | `587b45b4` |
| `sdk-typescript/README.md` | SAME | `204d77f8` | `204d77f8` |
| `contracts/decision.schema.json` | CHANGED | `c66771f9` | `7b687ec8` |
| `contracts/event.schema.json` | CHANGED | `bcd91807` | `a91aa4db` |
| `contracts/outcome.schema.json` | CHANGED | `e26ab8f6` | `dc2a36e6` |
| `contracts/venture-cell-charter.schema.json` | CHANGED | `2dacf7d1` | `c0948c88` |
| `authority/legal-principals.yaml` | CHANGED | `ea3cc45e` | `1916a982` |
| `policy/consequence_gate.py` | CHANGED | `85f6c2b2` | `c93844c2` |

## Safety Posture

- Default gateway is `DenyAllKernelGateway` (`mode: "disconnected"`, `connected: false`, `registered_service_identity: false`, `external_effects_enabled: false`).
- `supersession.ts` verifies HMAC-signed bridge-v2 envelopes (`decision.supersede`), deduplicates by `supersession_id`, ignores stale revisions (`stale_ignored`), refuses conflicting bodies and any message claiming `authority_created: true` or `financial_authority: true`, withdraws unsupported unexecuted proposals, and marks committed/collected records `reconcile_required` without erasing them.
- Zero real credentials, zero live funds, zero external publishing, zero `LIVE=true`.
