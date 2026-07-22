# Changelog

All notable changes to Arc Route are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Releases are generated from [Changesets](https://github.com/changesets/changesets);
see [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

## [Unreleased]

_No unreleased changes yet._

## [0.1.0] - 2026-01-15

The first public milestone of Arc Route. Establishes the protocol foundation:
the liquidity graph, route scoring, the routing engine, and the atomic
execution layer, plus the consumer-facing SDK.

### Added

- **Workspace** — pnpm + Turborepo monorepo under the `@arc-route/*` npm scope,
  with the root `tsconfig.json` path aliases and Turborepo build graph.
  See [README.md](./README.md).
- **`@arc-route/types`** — core domain types and schemas: `Intent`, `Route`,
  `Hop`, `ChainId`, `Token`, and bridge/scoring primitives. No runtime deps.
- **`@arc-route/shared`** — cross-package utilities, constants, codecs, and the
  EIP-1193 signer abstraction shared by client and SDK.
- **`@arc-route/graph`** — the liquidity graph: node/edge model, adjacency,
  depth-weighted path discovery, and hop constraints. See
  [execution-graph docs](./docs/architecture/execution-graph.md).
- **`@arc-route/scoring`** — the route scoring algorithm weighting cost, speed,
  reliability, and liquidity, with reliability as the dominant weight. See
  [route-scoring docs](./docs/routing/route-scoring.md).
- **`@arc-route/routing-engine`** — orchestration of the Discover → Simulate →
  Score pipeline over candidate paths. See
  [execution-pipeline docs](./docs/architecture/execution-pipeline.md).
- **`@arc-route/execution`** — atomic multi-hop execution with rollback and
  refund-at-source on failure. See
  [failure-recovery docs](./docs/routing/failure-recovery.md).
- **`@arc-route/client`** — transport client for the Arc Route API
  (REST + subscription).
- **`@arc-route/sdk`** — consumer-facing TypeScript SDK exposing
  `ArcRouteSDK.route()` / `.execute()` / `.quote()`. See
  [SDK reference](./docs/api/sdk-reference.md).
- **Apps** — reference `dashboard`, `explorer`, and `simulator` applications.
- **Tooling** — Biome (lint/format), Prettier (docs/config), Vitest (testing),
  Husky + lint-staged (pre-commit), Changesets (versioning). See
  [biome.json](./biome.json) and [turbo.json](./turbo.json).
- **Docs** — initial architecture, routing, bridges, security, protocol, and
  API documentation under [`docs/`](./docs).

### Security

- Settlement and validator-consensus model documented in
  [docs/security/settlement.md](./docs/security/settlement.md).
- Responsible-disclosure policy published in [SECURITY.md](./SECURITY.md).

[Unreleased]: https://github.com/arcroute/arc-route/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/arcroute/arc-route/releases/tag/v0.1.0
