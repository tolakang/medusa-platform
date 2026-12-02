# Draft: BUILD_PLAN.md Revision 8 (for the owner's review)

Status: **draft, not applied.** `BUILD_PLAN.md` is frozen; the owner unlocks it,
applies the text below and locks it again (`docs/PLAN_LOCK.md`). TASKS F-114.
Delete this file in the PR that applies the revision.

---

## 1. Revision note (top of the plan, above Revision 7)

> **Revision 8 (2026-12-02, owner: "Option B: a small client-safe shared package for the Cambodian place list").** A second shared package, `packages/kh-locations`, holds the Cambodian province / khan-srok / postal-code list and its pure helpers. Unlike the core, clients may use it: it has no Medusa, Node, server or React code and no runtime dependencies. The admin address widgets and the storefront address picker use this one copy. §4 (new §4.6), §4.2 (Never), §7 (images and watch paths). TASKS F-113, F-114.

## 2. §4.2, last paragraph: change "Never"

Old:

> **Never:** clients (they don't use the core), each app's `medusa-config.ts`, Dockerfile and entrypoint, and code only one app uses.

New:

> **Never:** clients (they don't use the core; code they share goes in a client-safe package, §4.6), each app's `medusa-config.ts`, Dockerfile and entrypoint, and code only one app uses.

## 3. New §4.6 (after §4.5 Tests)

> ### 4.6 Client-safe packages
>
> Some code is the same in backends **and** clients but has nothing to do with Medusa: plain data and pure functions. It can't go in the core, which clients never use. It goes in a small **client-safe package** under `packages/`:
>
> - **What may go in:** plain data and pure TypeScript functions only. No Medusa packages, no Node or server APIs (`fs`, `process`, `Buffer`, network), no React, no secrets or environment variables, and **no runtime dependencies** (`dependencies` stays empty). It must be safe in a browser bundle.
> - **How it is used:** apps list it as `"workspace:*"` in `dependencies` (a plain link; nothing to inject, as it has no Medusa peers). It is built with `tsc` to `dist/` (JavaScript and type declarations), and apps import the built output through its `exports`, like the core.
> - **Tests:** its own unit tests and its own CI entry, as the core (§4.5). Every app that uses it runs on every PR.
> - **Moving code in** is one PR: the package, every app switched to it, and the app copies deleted, after checking the copies are identical (differences are reported, not merged by guesswork). Data and its meaning stay the same (§4.4): the stored values (`province`, `city`, `postal_code`, `country_code`) don't change.
>
> | Package | Contents | Used by |
> |---|---|---|
> | `@medusa-platform/kh-locations` | Cambodian provinces / capital, khan / srok / krong and postal codes (Ministry of Posts and Telecommunications, Prakas No. 77, 30.12.2025, via Open Development Cambodia, CC BY-SA 4.0), the script that generates the list, and the helpers (`normalizeKh`, `matchOptions`, `provinceOptions`, `findProvince`, `districtOptions`, `findDistrict`, `KH_COUNTRY_CODE`) | the admin address widgets of all six backends; the address picker of the Ecommerce, POS, Booking, Reseller and Marketplace storefronts |
>
> The core does not keep a copy: the admin widgets import the package directly.

## 4. §7 (app standards): images and watch paths

Add to the images item (where the backend image builds the core first):

> An app that uses a client-safe package (§4.6) copies its `package.json` with the other manifests before the install, then the package itself, and builds it before the app (`pnpm --filter @medusa-platform/<package> build`). Storefront images do the same. The app's Dokploy **watch paths** add `packages/<package>/**`.

## 5. Revision table (end of the plan)

> | 8 | 2026-12-02 | Client-safe shared packages (new §4.6): `packages/kh-locations` for the Cambodian place list, used by backends' admin widgets and by storefronts; §4.2 "Never" points to it; §7 images and watch paths. TASKS F-113, F-114. |

---

## What the PR does after approval (for reference, not plan text)

- New `packages/kh-locations` (`@medusa-platform/kh-locations`): `src/data.ts` (generated), `src/index.ts` (helpers), `scripts/build-kh-locations.mjs` (moved from the storefronts, writes `src/data.ts`), unit tests moved from the core, `tsc` build, no dependencies.
- Backends (all six): `kh-address-editor.tsx` imports the package; the core's `lib/kh-locations*.ts` and its test are removed.
- Storefronts (Ecommerce, POS, Booking, Reseller, Marketplace): `KhLocationFields` and every other import use the package; `src/lib/data/kh-locations.ts`, `src/lib/util/kh-locations.ts` and `scripts/build-kh-locations.mjs` deleted. Wholesale untouched.
- Dockerfiles (eleven apps), lockfiles, CI entry for the package, category READMEs (watch paths).
- Copies checked before deleting (2026-12-02): the five storefronts' data, helpers, picker and script are byte-identical; the core's copy differs only in its header comment and import lines.
