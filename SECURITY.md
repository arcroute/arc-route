# Security Policy

Arc Route is an infrastructure protocol that handles value transfer across
chains. Security is a first-class concern and we are grateful to researchers
and users who help us find and fix issues responsibly.

## Reporting a vulnerability

**Do not open a public GitHub issue for any security vulnerability.**

Please report suspected vulnerabilities privately to:

> **security@arcroute.xyz**

Include as much of the following as possible to help us reproduce and assess
quickly:

- A clear description of the issue and the component affected
  (e.g. `packages/execution`, the settlement layer, a specific bridge adapter).
- Step-by-step reproduction, including chain IDs, token addresses, and any
  transaction hashes.
- The attack path: preconditions, exploit steps, and potential impact (fund
  loss, griefing, settlement failure, etc.).
- Suggested mitigations or a proof of concept.

You will receive an acknowledgment within **48 hours**. If you have not heard
back in that window, follow up via the same channel. Please do not escalate by
disclosing the issue publicly before a fix has been released.

### PGP

For sensitive reports, encrypt your message to:

```
Fingerprint: 9F4A C2B1 7E30 D5E8 1A6C  4B22 0D7F 3A91 EE55 2C40
```

The current public key can be fetched from the project's keyserver or requested
by email before you submit. We treat PGP-encrypted reports with the same
response timeline as plaintext reports.

## Response timeline

| Step | Target |
|------|--------|
| Acknowledgment of report | Within 48 hours |
| Initial assessment & severity | Within 5 business days |
| Fix or mitigation plan | Within 30 days (severity dependent) |
| Coordinated disclosure | After a release containing the fix is generally available |

We commit to keeping reporters informed at each stage and to crediting them in
the release advisory unless they prefer to remain anonymous. Critical issues
affecting user funds are prioritized and may trigger an out-of-band release.

## Scope

**In scope:**

- The routing, scoring, graph, and execution packages in this repository
  (`packages/*`).
- Settlement and validator-consensus logic described in
  [docs/security/settlement.md](./docs/security/settlement.md).
- First-party bridge adapters shipped in this repo and their integration with
  the bridge-selection registry.
- The SDK (`packages/sdk`) and client transport (`packages/client`) as they
  pertain to route integrity, signature handling, or fund safety.
- Reference applications under `apps/*` where a defect could mislead users
  into a lossy or unsafe route.

**Out of scope:**

- Vulnerabilities in third-party chains, bridges, or DEXs themselves — report
  those to the respective project. Arc Route depends on their security.
- Theoretical issues without a plausible path to impact.
- Spam, social engineering of maintainers, or denial of service via issue
  flooding.
- Issues in dependencies that are already fixed in a released version; instead,
  open a standard dependency-bump PR.

## Safe harbor

We will not pursue legal action against researchers who make a good-faith
effort to follow this policy, avoid harming users or disrupting service, and
give us reasonable time to remediate before any public disclosure.

## Disclosure

Fixed vulnerabilities are documented in [CHANGELOG.md](./CHANGELOG.md) and, for
material issues, summarized in a release advisory linked from the release
notes. We coordinate disclosure timing with the original reporter.
