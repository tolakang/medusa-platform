# @medusa-platform/kh-locations

Cambodian provinces / capital, khan / srok / krong and postal codes, with the
pure helpers the address pickers use. A **client-safe shared package**
(BUILD_PLAN.md §4.6): used by the admin address widgets of every backend and by
the storefronts. Plain data and pure TypeScript only: no Medusa, Node, server or
React code, and no runtime dependencies.

- `src/data.ts`: generated, do not edit by hand. Regenerate with
  `pnpm generate <province.csv> <district.csv>` (see the script's header).
- `src/index.ts`: `KH_COUNTRY_CODE`, `normalizeKh`, `matchOptions`,
  `provinceOptions`, `findProvince`, `districtOptions`, `findDistrict`.
- `pnpm build` writes `dist/esm` (bundlers), `dist/cjs` (Node) and
  `dist/types`; apps import the built output, so build it first.

Data: Ministry of Posts and Telecommunications, Prakas No. 77 (30.12.2025), via
Open Development Cambodia, CC BY-SA 4.0
(https://data.opendevelopmentcambodia.net/en/dataset/postal-codes). The data
and this package are shared under CC BY-SA 4.0.
