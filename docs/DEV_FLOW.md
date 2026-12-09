# Development Flow: Research → Build → Gates → Fix Cycle → Review → Record → Commit → Merge

> The builder (a person or an AI agent) follows this flow for **every** task in `docs/TASKS.md`: a feature, module, workflow, route, admin widget, client screen, CI or config change.
> **Read first, every time:** `CLAUDE.md` → `BUILD_PLAN.md` (frozen) → `docs/MEDUSA_SKILL.md` → this file → the task in `docs/TASKS.md` → the category `README.md`.
> **Core rule:** every decision and every fix rests on **evidence** (§6). Never guess.
> Section and gate numbers are stable: CI job names, scripts and READMEs point at them (`Gate 3`, `§7.1`, `§10`).

## Quick reference

| Step | Command (repo root) | Where |
|---|---|---|
| Everything for one category, L0–L5 (Kiri budget) | `scripts/test/run.sh <category>` (`--upgrade` adds L6) | §5 |
| Resilience: Redis, worker, DB connections (L7) | `scripts/test/resilience.sh <category>` | §5 |
| Light load, k6 on the Store API (L7) | `scripts/test/load.sh <category>` | §5 |
| Read-only check of a deployed site (L9) | `scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]` | §10 |
| All gates for one app | `scripts/verify.sh <category>/<app> --image` | §5 |
| Guardrails | `scripts/guard.sh <category\|all>` | §5 Gate 5 |
| One HTTP test file (fast loop) | `cd <category>/backend && pnpm test:integration:http integration-tests/http/<file>.spec.ts` | §5 Gate 3 |
| Fast test Postgres on Kiri (in memory) | `scripts/test/pg.sh up`, then `eval "$(scripts/test/pg.sh env)"` | §5 |
| All HTTP test parts at once (local) | `VERIFY_HTTP_PARALLEL=1 VERIFY_HTTP_SHARDS=4 scripts/verify.sh <category>/backend` | §5 Gate 3 |
| One part of the HTTP tests, as CI runs it | `scripts/verify.sh <category>/backend --http-shard 2/4` | §10 |
| Which apps CI will test for this branch | `scripts/test/affected.sh origin/main` | §10 |
| Whole-stack smoke (production image, Redis, worker) | `scripts/test/stack-smoke.sh <category>` (~20 s with a built image) | §5 Gate 4 |
| Browser tests (Playwright, desktop + phone, accessibility) | `scripts/test/e2e.sh ecommerce` (report: `e2e/report/`) | §5 Gate 4 |
| Upgrade path (base branch's image + an order → this image, same database) | `scripts/test/upgrade.sh ecommerce` (~2 min) | §5 Gate 2 |
| Medusa upgrade | `scripts/update-medusa.sh <category>` on its own branch | §4 |
| Local stack | `docker compose -f <category>/docker-compose.local.yml up -d` (Kiri, one stack at a time) | §5 Gate 2 |

```
pick task → research (reference sheet) → build in small steps → Gates 1–5
   ↑                                                         │ fail
   └──────── fix cycle (§6, evidence only, max 3 tries) ←────┘
pass → review + skill check (§7) → record in TASKS (§8) → commit (§9) → PR, CI, merge (§10)
```

---

## 1. Roles

One person or agent may play every role, but does each stage **in order** and skips none.

| Role | Owns | Stage |
|---|---|---|
| **Builder** | Research and implementation | 0–2 |
| **QA** | Gates and tests | 3–4 |
| **Reviewer** | Plan and skill conformity, guardrails, documents | 5 |
| **Release** | Record, commit, PR, CI, merge | 6–8 |
| **Owner** | Plan revisions, `plan-revision` label, Dokploy settings, `release/*` and production | — |

Several agent sessions may share one checkout. Check the branch (`git branch --show-current`) before every commit, commit only your own files, and never stash, reset or switch another session's branch. Use a separate git worktree for parallel work.

## 2. Stage 0: Pick the task

1. Take the **first unchecked task** of the current phase in `docs/TASKS.md`. Phases follow `BUILD_PLAN.md` §10.
2. Open the plan section the task cites. The plan text is the **requirement**; its acceptance criteria are the **definition of success**.
3. Branch from a fresh `main`: `git fetch origin && git switch -c feat/<category>-<task-id>-<slug> origin/main` (or `fix/…`, `chore/…`, `ci/…`, `docs/…`). Never work on `main`; never touch `release/*` (plan §8.1, D14).

## 3. Stage 1: Research and reference sheet (before writing code)

For every Medusa API, import, hook, step, option, CLI flag or env var the task needs, write one line in a **reference sheet**. It goes in the PR description:

```
REF <symbol or rule> — <source> — <quoted line or file:line>
e.g. REF completeCartWorkflow.hooks.validate — docs/MEDUSA_SKILL.md §6 (verified 2.23.1)
e.g. REF acquireLockStep — node_modules/@medusajs/core-flows/dist/locking/steps/acquire-lock.d.ts
```

- If `docs/MEDUSA_SKILL.md` covers it, cite the section.
- If not, climb the **evidence ladder** (`docs/MEDUSA_SKILL.md` §0): installed `.d.ts` → docs `.md` → official starters → release notes. A docs search tool (for example the Medusa docs MCP) may help find the page; cite the **page or file**, never the tool's answer.
- **No reference means you don't use it.** Find one, or mark the task Blocked (§6 stop rule).
- Check the matching **official reference** (`docs/MEDUSA_SKILL.md` §13) and follow its structure unless the plan says otherwise.

## 4. Stage 2: Implement

- **Extension points only** (`BUILD_PLAN.md` §6.1): modules, links, workflows with compensation, hooks, subscribers, jobs, API routes with middlewares, admin widgets and routes at their injection zones. Medusa's own admin forms are not edited.
- **Where the code goes** (plan §4): code only one app needs stays in that app; code several backends really share goes into `packages/medusa-core` (library mode, never under `plugins`); plain data and pure functions that clients share too go into a client-safe package (§4.6, e.g. `packages/kh-locations`: no runtime dependencies, no Medusa, Node, server or React code). A move into a shared package is one PR in which every app using it passes its tests, and it never renames a provider id, module key, table, link or migration file (§4.4).
- Work in small increments. After each one, run Gate 1 (§5) before going on.
- Every new write path goes through a **workflow** with compensation. Every new route gets **validation** and **auth** middleware.
- Custom modules: `pnpm medusa db:generate <module>`, and commit the migration **and** its `.snapshot-*.json`.
- Tests are written **with** the code, not after (Gate 3).
- **Medusa upgrades** are their own task: `scripts/update-medusa.sh <category>` on a branch (the weekly `medusa-update-check` workflow goes red when npm `latest` is newer), then read the release notes for every version skipped, log the findings and update `docs/MEDUSA_SKILL.md` §1.

## 5. Stage 3: Gates (all must pass)

`scripts/verify.sh <category>/<app> [--image]` runs Gates 1, 3 and 4 (and Gate 2 through the test runner and the image smoke test) exactly as CI does; `scripts/guard.sh` runs Gate 5. Use the commands below to run one gate by hand.

Locally: the container engine is **Kiri** (`~/.kiri/bin/docker`, context `kiri`). Start the category's Postgres with its `docker-compose.local.yml` (host port 55432) and pass the database settings, e.g.
`DB_HOST=localhost DB_PORT=55432 DB_USERNAME=medusa DB_PASSWORD=medusa scripts/verify.sh ecommerce/backend`.
Run one local stack at a time (they share host ports).

### Gate 1: Build and types
```bash
pnpm install --frozen-lockfile
pnpm build                 # backend: medusa build (also generates .medusa/types)
pnpm typecheck             # backend: tsc --noEmit (after build)
pnpm lint                  # storefronts: errors fail, warnings are reported
```
Apps that use `packages/medusa-core` or `packages/kh-locations` need those built first; `verify.sh` does it and runs their unit tests. Storefronts, portals and the POS app must build **without the backend running** (BUILD_PLAN §7.2).

### Gate 2: Database and boot (backend)
Run against a **fresh** Postgres, then once more against a database migrated by the previous commit (upgrade path):
```bash
pnpm medusa db:migrate --execute-safe-links --execute-safe-search < /dev/null   # stdin closed: a prompt fails instead of hanging
# Production start runs INSIDE .medusa/server, never in the project root
# (docs learn/deployment/general; from the root it fails with
#  "Could not find index.html in the admin build directory").
cp pnpm-lock.yaml pnpm-workspace.yaml .medusa/server/
(cd .medusa/server && pnpm install --prod --frozen-lockfile && pnpm start) &   # or the built image, see Gate 4
curl -fsS http://localhost:9000/health            # must return 200
curl -fsS -o /dev/null http://localhost:9000/app/ # must return 200 (server/shared mode)
```
`db:migrate` must print no prompt and no "links to delete". An unsafe link or search change is a **release step** (BUILD_PLAN §8.2), not part of the task.

The upgrade path is automated: `scripts/test/upgrade.sh <category> [base-ref]` builds the base branch's backend image (default `origin/main`), seeds it and places an order, then starts this checkout's image on the same database (its entrypoint migrates with the safe flags only), and fails if orders, line items, customers, products, variants, stock, reservations or payments changed, or if the new version's stack smoke fails. Run it when a change touches migrations, links, dependencies or the shared core; CI runs it for those PRs.

### Gate 3: Tests
```bash
pnpm test:unit
pnpm test:integration:modules   # src/modules/*/__tests__
pnpm test:integration:http      # integration-tests/http (routes, workflows, hooks); real Postgres
```
- While you work, run only the file you're changing: `pnpm test:integration:http integration-tests/http/<file>.spec.ts`. Run the whole set before you commit.
- Every HTTP spec file boots its own app and database (~30–60 s each). `verify.sh` runs them in `VERIFY_HTTP_SHARDS` separate Node processes (default 2, to stay under the heap limit); `VERIFY_HTTP_PARALLEL=1` runs those parts at the same time (about one core each; wholesale 168 s → 84 s with 2 parts on Kiri, TASKS F-116). CI runs them as parallel jobs instead (§10).
- Use the throwaway test Postgres (`scripts/test/pg.sh`: in memory, crash safety off) for tests; CI does the same. Never for real data. Strategy and later layers: `docs/TEST_STRATEGY.md`.

Minimum test set per task:
- One test per **acceptance criterion** the task touches (named after the criterion).
- One **negative** test per validation rule, auth rule or hook rejection.
- One **idempotency / retry** test for anything that runs from events, jobs, or around `completeCartWorkflow`.
- A **concurrency** test where the plan names a race (booking holds, commissions, vendor order split).

### Gate 4: Container and screen
```bash
scripts/verify.sh <category>/<app> --image      # builds from the repo root (BUILD_PLAN §7.1)
```
Categories with a stack smoke also run `scripts/test/stack-smoke.sh <category>` (server + worker + Redis together, one order end to end).

Backend: the image runs once with `MEDUSA_WORKER_MODE=server` (`/health` and `/app/` return 200) and once as `worker` with `DISABLE_MEDUSA_ADMIN=true` and `RUN_MIGRATIONS=false` (still running after 25 s). Clients: the standalone server answers on its port.

Categories with browser tests run them too (`scripts/test/e2e.sh <category>`); a new screen or flow gets a journey in `e2e/<category>/`.

A change to how the server, worker, Redis or database connections behave also runs `scripts/test/resilience.sh <category>` (Redis restart, worker down while an order is placed, database connections dropped); a change that can slow the Store API runs `scripts/test/load.sh <category>` (k6, 10 users for 60 s: under 1% failed, p95 under 1 s). The nightly run covers both for every category.

**Local staging** for a change to deploy, env, routing, cookies, CORS, payments or email: run `scripts/staging-local.sh <category> up` and `... <category> e2e` (Kiri, one stack at a time). It is the category's Dokploy staging on your Mac: one service per app, Traefik with HTTPS on `*.<category>.localhost`, the runbook's env lists checked, stand-ins for Resend (Mailpit), PayWay, Telegram, CAPTCHA and Google. A change to a runbook step or env variable updates both the runbook and `staging-local/<category>/`. See `docs/STAGING_LOCAL.md`.

**Screen check** for any change a user sees (storefront, portal, POS app, admin widget): open the changed screen in a browser on the local stack, do the task's main flow once, and check a phone-width view for client screens. Write what you checked (page, action, result) in the PR. For client bundles, confirm no server-only code reached the browser chunks.

### Gate 5: Guardrails (repo root)
`scripts/guard.sh <category|all>` (CI job `guard`) checks, among others:
```bash
git diff --name-only origin/main...HEAD -- BUILD_PLAN.md                       # plan frozen (unless the PR has the owner's plan-revision label)
grep -rnE "from ['\"]@medusajs/[^'\"]+/dist" $D/src                            # no dist imports
grep -nE '"@medusajs/[^"]+": *"([\^~]|latest|\*)' $D/package.json             # exact pins / catalog only
grep -rnE "from ['\"]zod['\"]" $D/src                                          # use @medusajs/framework/zod
grep -rn -A2 "createWorkflow(" $D/src | grep -E "async +(function|\()"         # workflow fn not async
grep -rnE "@ts-ignore|@ts-nocheck|as any\b" $D/src                             # no new type suppression
grep -n "patchedDependencies" $D/package.json $D/pnpm-workspace.yaml 2>/dev/null # no pnpm patch
git ls-files | grep -E '(^|/)\.env(\.[a-z]+)?$' | grep -v '\.env\.example$'    # no env files committed
git grep -nE '^(<<<<<<<|>>>>>>>|\|\|\|\|\|\|\|)( |$)' -- .                     # no merge conflict markers
grep -c -- "--execute-safe-links --execute-safe-search" $D/docker-entrypoint.sh 2>/dev/null  # backend: must print 1
```
It also checks the shared packages (core peers match the catalog; client-safe packages have no dependencies and no Medusa, Node or React imports) and that every app is in CI's `verify` matrix and every backend's HTTP-test parts are in the `http-tests` matrix. Migrations of custom modules may only create or alter **their own prefixed tables**; any `alter table` on a core table is forbidden.

## 6. Stage 4: Fix cycle (evidence-based, no guessing)

Run this loop for **each** failure from any gate or CI job, one failure at a time:

```
1. CAPTURE   exact command + first error message verbatim + file:line (CI: job name + log lines)
2. CLASSIFY  compile/type | boot/config | migration | test assertion | behaviour vs acceptance | environment | flaky
3. EVIDENCE  find the rule that explains it, via the ladder (MEDUSA_SKILL §0):
               installed .d.ts  →  docs .md  →  official starter  →  release notes  →  package source
             write:  EVIDENCE <source> — "<quoted line>"
4. CAUSE     "Because <evidence>, the failure is caused by <X>."  (one sentence)
5. FIX       smallest change that the evidence supports; touch nothing else
6. RE-RUN    the failing command, then ALL gates again from Gate 1
7. LOG       append to the PR fix log: failure | evidence | cause | fix | result
```

**Allowed evidence** is only what you can point to: a file path with line, a docs URL with a quoted sentence, a starter file, a release note, or the tool's own error output. "I think", "usually" and "in other projects" are **not** evidence.

**Flaky CI** (passes locally, fails on an unrelated step such as a dropped DB connection): re-run the failed job **once** and record it in the PR. A second failure is a real failure: start the cycle.

**Forbidden fixes** (never, even if they make the gate pass):
- Inventing or renaming an API, import or option without a reference.
- `any`, `@ts-ignore` or `@ts-nocheck` to silence types; loosening `tsconfig`.
- Skipping, deleting, `.only`-ing or weakening a test or assertion; changing acceptance criteria.
- `--no-verify`, disabling CI jobs, matrix entries or guardrails.
- Loosening version pins, `pnpm patch`, editing `node_modules`, forking or copying core workflow code.
- Editing `BUILD_PLAN.md` (only through an owner-approved revision) or the plan lock files.
- Running `db:sync-links --execute-all` or `db:migrate:search --execute-all-search` to make a gate pass.

**Stop rule:** if the same failure survives **3 fix attempts without new evidence**, STOP.
1. Mark the task `[!] Blocked` in `docs/TASKS.md` with the captured error and the evidence gathered so far.
2. Report to the human. Do not keep trying variations.

## 7. Stage 5: Review (Reviewer hat)

Answer each question with yes or no plus a pointer. Any "no" sends the task back to the fix cycle.
1. Does the change do **exactly** what the plan section and task describe, and nothing more?
2. Does every Medusa symbol in the diff appear in the reference sheet with a valid source?
3. Do all acceptance criteria touched have a passing test named after them?
4. Do all write paths use workflows with compensation? Do all new routes have validation + auth + CORS where needed (custom prefixes)?
5. Are event, job and cart-completion code paths idempotent and tested for retry?
6. Are migrations and snapshots committed, touching only custom tables?
7. Is shared code in the right place (§4), and does every app that uses it pass?
8. Did any new env var go into that app's `.env.example` with a comment (and its category README if it's a deploy setting)?
9. Did the screen check (Gate 4) pass for user-facing changes?
10. Are Gates 1–5 green in the latest run?

Optional extra pass: run the `/code-review` skill on the branch.

### 7.1 Skill check and documents before every merge (owner rule, 2026-10-15)

After every finished task or phase, **before the PR is merged and pushed to `main`**:

1. Load the `medusa-v2` skill (`.claude/skills/medusa-v2/SKILL.md`) and check every Medusa API, import, option, step, route rule and error type in the diff against `docs/MEDUSA_SKILL.md`. Anything not in it is confirmed through the evidence ladder (§0 there) and **added to `docs/MEDUSA_SKILL.md`** with its source.
2. Scan the diff for the skill's hard rules: zod only from `@medusajs/framework/zod`; `MedusaError`, never `throw new Error`; `ContainerRegistrationKeys` or module constants, never magic container keys; no `async` workflow constructors; a workflow for every write; validation, auth and CORS on every new route.
3. Update every related document in the same PR: `docs/TASKS.md` (tick, findings log, session handoff), the category `README.md`, the app `README.md`, `.env.example` for new settings, Dokploy watch paths and staging docs for new shared folders, `docs/MEDUSA_SKILL.md` for newly verified facts, and version mentions after an upgrade (`git grep` the old version). The plan changes only through an owner-approved revision.
4. Write the result in the PR description: the reference sheet and a line `Skill check (DEV_FLOW §7.1): ✅`.

## 8. Stage 6: Record in `docs/TASKS.md`

- Tick the task: `- [x] P3-04 … — done: <short sha>, tests: <n passed>, refs: MEDUSA_SKILL §6`.
- Blocked: `- [!] … — blocked: <error>, evidence so far: <…>`.
- If reality contradicts the plan, add a row to the **Findings log** in `docs/TASKS.md` first. Architecture or scope changes need human approval before you continue (draft the revision in a separate file for the owner); implementation details (e.g. an exact method name) follow the evidence and are logged.

## 9. Stage 7: Commit

- Conventional commits, scoped by category or `core`: `feat(booking): add slot hold workflow`, `fix(pos): …`, `refactor(core): …`, `test(reseller): …`, `ci: …`, `docs(skill): …`.
- One task per branch and PR. The commit includes code, tests, migrations, `.env.example` changes and the `docs/TASKS.md` update.
- Commit only when Gates 1–5 are green **locally**. Never commit `.env` files.

## 10. Stage 8: Push, CI, merge

1. `git push -u origin <branch>` and open a PR using the template below.
2. **CI** (`.github/workflows/ci.yml`) runs the same gates:
   - `guard`: `scripts/guard.sh all`.
   - `changes`: which apps to test. On a PR, only the apps the diff touches (`scripts/test/affected.sh origin/main`): an app's own folder → that app; `packages/<pkg>/**` → the apps that depend on it; Markdown and local-only files → none; anything else (`scripts/**`, `.github/**`, root manifests, lockfile) → every app. On `main`: every app. The run's summary page lists the apps tested.
   - `verify (<app>)`: `scripts/verify.sh <app> --image` for each of those apps, except the backends' HTTP integration tests (`VERIFY_SKIP_HTTP=1`).
   - `http-tests (<backend> i/n)`: those backends' HTTP integration tests, split into parts that run at the same time (`scripts/verify.sh <backend> --http-shard i/n`, Jest `--shard`). Part counts are in `scripts/test/ci-apps.txt`; add one when a backend's slowest part passes ~6 minutes.
   - `stack-smoke (<category>)`: for each affected category with a `<category>/docker-compose.test.yml`: `scripts/test/stack-smoke.sh <category>` starts the production image with Redis and a separate worker, seeds it, places an order by API, checks it in the admin and checks the worker handled `order.placed` (`docs/TEST_STRATEGY.md` L4).
   - `e2e (<category>)`: for each category with browser tests (`e2e/<category>/`) where any app is affected (backend, storefront, portal or POS app): `scripts/test/e2e.sh <category>` runs Playwright against the test stack with its storefront, at desktop and phone size, with an accessibility check (serious and critical WCAG A/AA issues fail; a known one may be listed in `e2e/a11y.ts` with its finding until fixed). On failure the report and traces are uploaded as the `e2e-<category>` artifact.
   - `upgrade (<category>)`: for PRs that can change a category's database (its backend's migrations, links, `package.json`, lockfile, Dockerfile or entrypoint; `packages/medusa-core/**`; `pnpm-workspace.yaml`): `scripts/test/upgrade.sh <category> origin/<base>` (see Gate 2).
   - `ci-ok`: passes only when all of the above passed; a job counts as passed when it was skipped because no app was affected. It is the one check the `protect main` ruleset requires.
   A new app needs a line in `scripts/test/ci-apps.txt` (backends with their part count); `guard` fails otherwise. To see what a branch will test: `scripts/test/affected.sh origin/main`.
   Other workflows (not required checks): **`nightly.yml`** (20:00 UTC and manual) runs every layer for every category: all browser tests and a Grype scan of their images, `upgrade.sh` from `main` as of 7 days ago, `resilience.sh`, `load.sh` and `pnpm audit --prod`; Grype and audit fail on critical only; a failure opens or comments one issue labeled `nightly`, and the next green night closes it. **`deploy-check.yml`** (every 30 min and manual) runs `scripts/test/deploy-check.sh` (GET only) against each line of the `STAGING_TARGETS` repository variable (`<category> <api-url> <shop-url> [publishable-key]`), with a Telegram alert when its secrets are set. **`release-check.yml`** is the same check against production, started only by the owner after moving `release/*`.
3. If CI fails, go back to the fix cycle (§6), treating the CI log as the captured error.
4. A PR that edits `BUILD_PLAN.md` passes `guard` only with the owner's **`plan-revision`** label.
5. Before merging: the PR is up to date with `main` (resolve conflicts on the branch, never on `main`), and no other open PR is based on this branch. Then turn on **squash auto-merge**: GitHub merges once `ci-ok` is green and holds it when anything fails. Never force-push `main`. Squash merges delete the branch (repo setting).
6. Dokploy redeploys only the apps whose watch paths changed (including `packages/**` they use). Smoke-test staging before production (BUILD_PLAN §8.2). Production (`release/*`) moves only when the owner does it.

**PR description template**
```
Task: <ID> — <title>          Plan: BUILD_PLAN.md §<x.y>
Reference sheet:
  REF … — … — …
Gates: build ✅ typecheck ✅ lint ✅ migrate(fresh) ✅ migrate(upgrade) ✅ health ✅ tests <n>/<n> ✅ image ✅ guard ✅
Screen check: <page — action — result | n/a>
Acceptance criteria covered: <list → test names>
Fix log:
  <failure> | <evidence> | <cause> | <fix> | <result>
Deviations logged: <none | docs/TASKS.md row #>
Skill check (DEV_FLOW §7.1): ✅
```

## 11. Definition of Done (per task)

- [ ] Plan requirement implemented; nothing extra.
- [ ] Reference sheet complete; every symbol sourced.
- [ ] Gates 1–5 green locally **and** in CI (`ci-ok`).
- [ ] Acceptance-criteria tests, negative tests, and idempotency/concurrency tests where relevant.
- [ ] Screen check done for user-facing changes.
- [ ] Migrations + snapshots committed; `.env.example` and READMEs updated for new settings.
- [ ] Skill check (§7.1) done and every related document updated.
- [ ] `docs/TASKS.md` ticked with evidence; deviations logged.
- [ ] Merged to `main` through a squash PR with CI green.
