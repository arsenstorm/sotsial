# Contributing to Sotsial

Thanks for your interest in contributing to Sotsial.

Before opening a pull request:

- search [existing issues](https://github.com/arsenstorm/sotsial/issues) and
  [pull requests](https://github.com/arsenstorm/sotsial/pulls) so work does not
  duplicate an existing thread
- read [AGENTS.md](./AGENTS.md) for repository code standards and automation
  guidance
- do not report security vulnerabilities in public issues or pull requests; see
  [SECURITY.md](./SECURITY.md)

## Development

Install dependencies from the repository root:

```bash
bun install
```

Useful commands:

```bash
bun run check   # lint the whole repository (ultracite/Biome)
bun run fix     # auto-fix lint and formatting issues
```

For the published `sotsial` package (in `packages/sotsial`):

```bash
cd packages/sotsial
bun x tsc --noEmit   # typecheck
bun test             # run tests (no network required)
bun run bundle       # build dist/
```

## Provider changes

Provider code follows a shared pattern — read an existing provider (e.g.
`packages/sotsial/src/providers/facebook.ts`) before adding or changing one:

- validate posts **before** any network call and return a typed error
- loop accounts individually so one failure does not abort the batch
- parse provider API error bodies into readable error messages
- never place tokens or client secrets in URLs when a header or POST body works
- add a no-network test file (`*.test.ts`) alongside the provider

## Releases

Bump the `version` in `packages/sotsial/package.json` on `main` — the publish
workflow detects the change, runs checks, publishes to npm with provenance, and
creates a GitHub release. Versions matching `*-beta.*` are published under the
`beta` dist-tag and marked as pre-releases.

## Templates

- [Pull request template](./.github/PULL_REQUEST_TEMPLATE.md)
- [Bug report](./.github/ISSUE_TEMPLATE/bug-report.yml)
- [Feature request](./.github/ISSUE_TEMPLATE/feature-request.yml)
