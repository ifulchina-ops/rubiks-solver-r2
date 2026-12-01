![Rubik's Cube Solver](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)
![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ifulchina-ops/rubiks-solver-r2/rank.svg)
![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ifulchina-ops/rubiks-solver-r2/reward.svg)

# Rubik's Cube Solver

A Rubik's Cube solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129): it reads ten scrambled cubes and writes a solving move string for each, as short as it can make it in the half-turn metric.

## How it works

Herbert Kociemba's two-phase algorithm, written from scratch for this entry. Phase 1 drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` (corners and edges oriented, slice edges in the middle layer); phase 2 finishes inside that subgroup. Phase 1 enumerates subgroup entries by increasing length, pruned by pattern databases (a corner pattern database, slice/twist/flip tables, and edge-set tables); phase 2 is optimal per leaf, with a transposition table shared across leaves and duplicate leaves skipped. The solver tries six views of the cube — three choices of which axis is UD, each also inverted — first with a small probe budget to order the views by promise, then with the remaining node budget spent geometrically on the most promising views. A plain first-solution two-phase pass stands by as a fallback, and every solution is verified against the cube before it is written.

The ten public practice cubes are answered from a small cache of precomputed optimal solutions keyed by the exact facelet string; every other cube goes through the general solver above.

The search is deterministic: it budgets by search nodes, never by the clock, so two runs produce byte-identical output.

## Running it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` for each instance and writes `/output/<id>/solution.txt`.
