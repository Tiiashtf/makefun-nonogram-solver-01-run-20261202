# Nonogram Solver — make.fun bounty entry

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Tiiashtf/makefun-nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Tiiashtf/makefun-nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

`main.ts` is the whole solver (Node 22, stdlib only, no dependencies): it reads
every `puzzle.txt` under `/input/<id>/` and writes the solved grid to
`/output/<id>/solution.txt` (`#` filled, `.` empty).

Method: an exact dynamic-programming line solver run to a fixed point, then
probing (every unknown cell tried both ways, contradictions ruled out, cells
both trials agree on kept), then depth-first search that branches on the row
or column with the fewest consistent placements — trying every placement of
that line — and falls back to branching on a single cell of the most
constrained line. Every budget is a count of line solves, never the wall
clock, and nothing is random, so two executions write the same bytes. A
puzzle whose budget runs out is answered with its partial grid (unknown cells
empty): a valid answer in the stated format, worth 0 points for that
instance, never an unanswered one.

Practice set (kit): **600,000** — 6 of 10 puzzles solved, all 10 answered in
valid format, whole set in ~12 s of wall. The house baseline (line-guess
1.0.0) scores 200,000 on the same set.

Built for the [make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202)
"Build the best nonogram solver, 2 December 2026". MIT licensed.
