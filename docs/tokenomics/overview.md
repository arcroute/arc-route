# ROUTE Tokenomics — Overview

> **Status: Coming Soon.**
> The ROUTE token is not yet live. This document outlines the intended role of
> the token within the Arc Route protocol. All specifics — supply, allocations,
> vesting, and launch mechanics — are provisional and will be finalized and
> published here ahead of any launch. Treat nothing in this document as a
> commitment or an offer.

The ROUTE token is designed to align the participants who secure and operate
Arc Route — validators, solvers, liquidity providers, and the broader
community — with the long-term health of the protocol. Its role is narrowly
scoped to functions where economic alignment improves protocol safety or
performance, and it is deliberately not the center of the routing experience:
users route capital through Arc Route without needing to hold or think about
ROUTE.

## Intended utility

The token's design revolves around a small number of functions, each tied to a
real protocol need:

- **Validator staking.** Validators in the [settlement layer](../security/settlement.md)
  stake ROUTE to participate in consensus. Stake at risk creates a
  slashing-aligned incentive to attest honestly, reinforcing the supermajority
  finality model.
- **Solver alignment.** Solvers that execute routes may stake or post ROUTE
  as a performance and honesty bond, prioritized in route assignment. This
  gives the protocol a lever against misbehaving or poor-performing solvers
  beyond simple reputation.
- **Fee distribution.** A portion of protocol fees is intended to flow to
  staked participants (validators and, where applicable, liquidity providers),
  creating a sustainable reward stream tied to actual protocol usage rather
  than inflationary subsidies.
- **Governance.** ROUTE is planned to govern protocol parameters that benefit
  from decentralized input — for example, [scoring weights](../routing/route-scoring.md),
  supported chain and bridge lists, and risk thresholds. Parameter governance
  is bounded: it cannot override the protocol's core invariants (reliability
  dominance, atomicity, supermajority consensus).

Utility is constrained to these functions. ROUTE is not a medium of exchange
for routing, and users do not pay or receive ROUTE by using Arc Route.

## Why a token

Arc Route's security model depends on independent validators attesting route
outcomes and on solvers executing routes honestly. A staked token with
slashable value gives the protocol an objective, economic way to enforce that
behavior — something pure off-chain reputation cannot provide. Concentrating
the token's role on staking and alignment keeps it tied to protocol safety
rather than speculation.

## Launch

`$ROUTE` launches on **[Robinhood Chain](../protocol/robinhood-chain.md)** (chain
ID `4663`) via the **[Pons](https://docs.ponsfamily.com/)** fair-launch
launchpad, with a fixed supply of 1,000,000,000 ROUTE. The contract address is
announced at launch — until then there is no official `$ROUTE`, and any token
claiming to be Arc Route is an impersonation.

## Provisional allocations (subject to change)

Final allocations, percentages, and vesting schedules will be published in a
dedicated tokenomics document ahead of launch. At a high level, the intended
direction is:

| Allocation | Purpose |
|------------|---------|
| Community / ecosystem | Incentives for liquidity provisioning, integrator grants, and decentralized distribution. |
| Validators & staking | Securing the settlement layer; slashable stake. |
| Team & contributors | Long-term alignment with multi-year vesting and cliffs. |
| Treasury | Protocol reserves for ongoing development, security audits, and grants. |
| Early backers | Initial supporters, with vesting aligned to protocol milestones. |

Exact percentages and vesting terms are not finalized. When they are, this
section will be replaced with a full breakdown including supply, release
schedule, and any caps or locks.

## What ROUTE is not

- **Not required to route.** Users move capital through Arc Route without
  holding ROUTE. Routing, simulation, scoring, and execution do not depend on
  the user's token balance.
- **Not a governance veto over safety.** Governance can tune parameters, but
  cannot override the protocol's invariants (atomicity, reliability-weighted
  scoring, supermajority settlement).
- **Not an investment contract.** Nothing here is an offer to sell or a
  solicitation to buy securities. ROUTE is a utility token for protocol
  coordination.

## Roadmap alignment

Token launch and staking utility are targeted for Phase 3 (Expansion), after
the protocol has proven mainnet execution and settlement in Phase 2. Launching
utility before the layers it secures are battle-tested would put the cart
before the horse. See the [roadmap](../../ROADMAP.md#phase-3--expansion).

## Disclaimer

This document describes a forward-looking design. Token mechanics, supply,
allocations, and launch timing may change as the protocol develops and as legal
and regulatory considerations are finalized. Nothing here constitutes financial
advice or an offer. For announcements, follow
[**@arcroutesol on X**](https://x.com/arcroutesol) and watch this document for
the finalized tokenomics ahead of launch.
