<!--
Thank you for opening a pull request to arc-route!

Please fill out every section below. PRs that are incomplete or that do not
follow the conventional commit conventions in the title will be blocked by CI.

PR title convention (Conventional Commits):
  <type>(<optional scope>): <short lowercase imperative subject>

  Examples:
    feat(routing-engine): add multi-criteria arc routing solver
    fix(scoring): correct tie-break ordering for equal-weight candidates
    docs: update CONTRIBUTING with changesets workflow
-->

## Summary

<!-- One or two sentences describing what this PR does, written for a reviewer
who is not already familiar with the change. -->

## Motivation

<!-- Why is this change needed? Link any relevant issues with `Closes #123`
or `Refs #123`. Include context that motivated the work (bug report, feature
request, perf regression, design discussion, etc.). -->

## Changes

<!-- Bullet list of the notable changes. Group logically if large. -->

-

## Type of change

<!-- Check the type(s) that apply. This should match the PR title prefix. -->

- [ ] `feat` — A new feature
- [ ] `fix` — A bug fix
- [ ] `docs` — Documentation only changes
- [ ] `refactor` — Code change that neither fixes a bug nor adds a feature
- [ ] `test` — Adding or correcting tests
- [ ] `chore` — Build, CI, tooling, dependencies, or other maintenance

## Breaking changes

<!-- If this PR introduces breaking changes, describe them and the migration
path. Delete this section if there are none. -->

-

## Checklist

- [ ] PR title follows Conventional Commits format (`type(scope): subject`)
- [ ] My code follows the project's Biome formatting and lint rules
- [ ] I have run `pnpm typecheck` and it passes locally
- [ ] I have added/updated tests for my changes and `pnpm test` passes
- [ ] I have updated relevant documentation (README, JSDoc, changelog)
- [ ] If this is a user-facing change, I have added a changeset
      (`pnpm changeset`)
- [ ] I have added or updated CODEOWNERS coverage if new areas were touched
- [ ] No new lint warnings, console.log statements, or secrets were introduced
