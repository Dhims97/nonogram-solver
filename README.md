# Nonogram Solver — the best nonogram solver in one file

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Dhims97/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Dhims97/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver in a single TypeScript file: exact
DP line solving to a fixed point, full probing (every unknown cell tried
both ways, with incremental propagation), and depth-first search that
branches on whole lines — the line with the fewest consistent placements,
each placement fixing the entire line — with a single-cell fallback. All
budgets are counted in line solves, never in wall time, and there is no
clock, no randomness and no network use, so two executions write the same
bytes.

## Measured performance

On the kit's practice set (10 puzzles: 4 small, 2 medium, 4 large
60–70 a side), run as `node /bot/main.ts`:

- **Score 600,000 / 1,000,000** — 6 of 10 puzzles solved (all 4 small and
  both medium); the 4 large puzzles are answered in the stated format but
  unsolved.
- The house baseline, make.fun's own line-guess 1.0.0, scores **200,000**
  on the same set (2 of 10).
- Whole set in **~10 s** locally, well inside the 60 s wall budget.
- The same 600,000 on three freshly drawn sets from the published
  generator (different seeds), each in 9–11 s.
- Two runs write byte-identical outputs (determinism checked).

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `/input/<id>/puzzle.txt` for `i001`–`i010` (or
`$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` for each,
creating the directories itself. Plain JavaScript in a `.ts` file — Node
22 strips types natively, nothing is installed.

## How it works

1. **Parse** `puzzle.txt`: width, height, then the block lengths of every
   row and every column.
2. **Line solve** each line exactly with a forward/backward DP over block
   placements, writing every cell all consistent placements agree on.
   Scratch buffers are reused across calls.
3. **Propagate** rows and columns to a fixed point with dirty-line
   tracking.
4. **Probe** at the root: every unknown cell is tried filled and empty
   with incremental propagation (only the changed cell's row and column
   start dirty). A value that contradicts is ruled out; cells both trials
   agree on are set. Repeats until a full pass moves nothing.
5. **Search** depth-first: branch on the line with the fewest consistent
   placements (counted by a capped DP), enumerating its placements when
   there are few, else branching on one cell of the most constrained
   line. Filled first (planted density is above one half).
6. **Budget** each puzzle by work (line solves), sized by puzzle size, so
   the whole set stays inside the wall on any machine. An unsolved puzzle
   is still answered with its partial grid in the stated format, so the
   entry always passes the format gate.

## License

MIT — see `LICENSE`.
