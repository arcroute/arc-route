# Contributing to Arc Route

Thanks for your interest in contributing to Arc Route. This document covers
everything you need to get a change merged, from local setup to the release
process. Arc Route handles value transfer, so we hold every contribution to a
high bar for correctness, testing, and review.

> First time here? Skim [README.md](./README.md) for the architecture overview
> and the [design philosophy](./README.md#design-philosophy) so your change
> aligns with the project's intent.

---

## Development setup

### Prerequisites

- [Node.js](https://nodejs.org/) `>= 20`
- [pnpm](https://pnpm.io/) `>= 9` — enable with `corepack enable && corepack prepare pnpm@9.15.0 --activate`
- A git client

### Bootstrap

```bash
git clone https://github.com/arcroute/arc-route.git
cd arc-route
pnpm install
pnpm build
```

`pnpm install` wires up the workspace via `pnpm-workspace.yaml` and installs
Husky git hooks. `pnpm build` runs the [Turborepo](https://turbo.build/) build
graph across all packages in dependency order (`^build`).

### Day-to-day commands

| Command | Description |
|---------|-------------|
| `pnpm dev` | Run all packages in watch/dev mode (persistent). |
| `pnpm build` | Build the full workspace via Turborepo. |
| `pnpm test` | Run the Vitest suite across the workspace. |
| `pnpm typecheck` | `tsc --noEmit` per package. |
| `pnpm lint` | Biome check across the repo. |
| `pnpm format` | Prettier write across supported files. |
| `pnpm changeset` | Add a changeset for a user-facing change. |

You can scope a command to one package with `--filter`:

```bash
pnpm --filter @arc-route/scoring test
pnpm --filter @arc-route/graph build
```

---

## Project structure

Arc Route is a pnpm + Turborepo monorepo. Packages live under `@arc-route/*`
and depend on each other through the path aliases declared in the root
[`tsconfig.json`](./tsconfig.json).

```
packages/
  types/            # Domain types & schema (no runtime deps)
  shared/           # Utilities, constants, codecs
  graph/            # Liquidity graph: nodes/edges, path discovery
  scoring/          # Route scoring
  routing-engine/   # Orchestration: discover → simulate → score
  execution/        # Atomic execution, rollback, refund-at-source
  client/           # Transport client for the Arc Route API
  sdk/              # Consumer-facing SDK

apps/
  dashboard/  explorer/  simulator/
```

Dependency direction is strictly **downward**: `types` and `shared` depend on
nothing; `graph` and `scoring` depend on those; `routing-engine` composes them;
`execution` consumes the chosen route; `client` and `sdk` sit on top. Do not
introduce cycles — Turborepo will refuse to build a cyclic graph.

---

## Coding standards

- **TypeScript strict.** The root `tsconfig.json` enables `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `noUnusedLocals`, and
  `noUnusedParameters`. New code must pass `pnpm typecheck` cleanly.
- **No `any` without justification.** Biome flags `noExplicitAny`. If you
  genuinely need an escape hatch, add a code comment explaining why.
- **Biome for lint and format.** Lint rules are defined in
  [`biome.json`](./biome.json). Run `pnpm lint` before pushing.
- **Formatting.** Prettier handles `.json/.md/.yml`; Biome handles TS/JS.
  `lint-staged` runs both on staged files via the Husky `pre-commit` hook.
- **Type-only imports.** Use `import type` / `export type` (enforced by Biome
  `useImportType`).
- **Conventional commits.** Use the [Conventional Commits](https://www.conventionalcommits.org/)
  format so Changesets and the changelog stay consistent:

  ```
  feat(scoring): weight reliability above cost
  fix(execution): refund at source on hop-2 revert
  docs(routing): clarify slippage model
  chore(deps): bump vitest to 2.1.5
  ```

  Scopes usually map to a package name (`graph`, `scoring`, `sdk`, …).

---

## Pull request process

1. **Branch** from `main`. Use a descriptive name:
   `feat/scoring-reliability-weight` or `fix/execution-refund-race`.
2. **Write tests.** Every behavioral change needs Vitest coverage in the
   relevant package's `test/` or co-located `*.test.ts`. See _Testing_ below.
3. **Add a changeset** for any user-facing change (API, behavior, exports):
   ```bash
   pnpm changeset
   ```
   Select the affected package(s) and bump type (`patch`/`minor`/`major`).
   Internal-only refactors do not need a changeset.
4. **Pass CI locally** before pushing:
   ```bash
   pnpm lint && pnpm typecheck && pnpm test
   ```
5. **Open the PR** against `main`. Fill in the template: what changed, why,
   how it was tested, and any breaking changes.
6. **Review.** A maintainer will review for correctness, design fit, and test
   coverage. Address feedback inline; force-push to the same branch is fine.
7. **Merge.** Squash-and-merge once approved and CI is green. Changesets are
   consumed at the next release.

---

## Testing requirements

- Use [Vitest](https://vitest.dev/). Tests are colocated with source
  (`*.test.ts`) or in a package-level `test/` directory.
- **Unit tests** for pure logic (scoring weights, graph traversal, codecs).
- **Integration tests** for cross-package flows live in the root
  [`tests/`](./tests) directory and exercise the routing → execution path.
- **Fixtures** for chain/bridge payloads live in [`fixtures/`](./fixtures).
  Prefer extending a fixture over hand-rolling inline data.
- Target meaningful coverage of branches and edge cases — failed hops,
  insufficient liquidity, max-hop exhaustion, slippage breaches. We do not
  enforce a hard coverage gate, but reviewers will ask for it on value paths.
- Determinism matters. Mock time and RPC responses; do not hit live networks
  from the default suite. Long-running scenarios belong in
  [`benchmarks/`](./benchmarks).

---

## Versioning & releases

We use [Changesets](https://github.com/changesets/changesets) to manage
versions and the changelog.

- `pnpm changeset` records a change against one or more packages.
- The `Version Packages` PR (opened automatically by CI) consumes pending
  changesets, bumps versions, and updates [CHANGELOG.md](./CHANGELOG.md).
- On merge of that PR, `pnpm release` builds and publishes affected packages
  to npm under the `@arc-route/*` scope.

Arc Route follows [Semantic Versioning](https://semver.org/). Anything that can
break a consumer (type, runtime behavior, public API) is a `major` while
pre-1.0 and a `minor` once stable.

---

## Code of conduct

By participating you agree to uphold the
[Contributor Covenant Code of Conduct](./CODE_OF_CONDUCT.md). Be excellent to
each other.

---

Questions about contributing? Open a
[GitHub Discussion](https://github.com/arcroute/arc-route/discussions) or reach
out on [X](https://x.com/arcroutesol). Thanks for helping make Arc Route
better.
