// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Reads every instance under /input/<id>/puzzle.txt and writes the solved grid to
// /output/<id>/solution.txt ('#' filled, '.' empty, one line a row).
//
// Method: exact DP line solving to a fixed point, then depth-first search that
// branches on the line (row or column) with the fewest consistent placements,
// trying every placement of that line; when no line has few placements it
// branches on a single cell of the most constrained line. Every budget is a
// count of line solves, never the wall clock, and nothing is random, so two
// executions write the same bytes. A puzzle whose budget runs out is answered
// with its partial grid (unknown cells empty): a valid answer in the stated
// format, worth 0 points for that instance, never an unanswered one.
//
// Node 22 runs this file as it is (erasable TypeScript only: plain JavaScript
// syntax, no imports beyond node built-ins).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const w = puzzle.width;
  const h = puzzle.height;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < h; y++) {
    if (!same(lineClue(grid.subarray(y * w, (y + 1) * w)), puzzle.rows[y])) return false;
  }
  for (let x = 0; x < w; x++) {
    const col = new Int8Array(h);
    for (let y = 0; y < h; y++) col[y] = grid[y * w + x];
    if (!same(lineClue(col), puzzle.cols[x])) return false;
  }
  return true;
}

// One solver per puzzle: reusable scratch buffers sized for its longest line,
// so the hot line solver allocates nothing.
class Solver {
  constructor(maxL) {
    this.maxL = maxL;
    const maxK = Math.ceil(maxL / 2);
    this.maxK = maxK;
    const L = maxL;
    const K = maxK;
    this.emptyBefore = new Int32Array(L + 1);
    this.filledBefore = new Int32Array(L + 1);
    this.fwd = new Uint8Array((K + 1) * (L + 1));
    this.bwd = new Uint8Array((K + 1) * (L + 2));
    this.canEmpty = new Uint8Array(L);
    this.fillMark = new Int32Array(L + 1);
    this.lineBuf = new Int8Array(Math.max(128, maxL));
    this.lineOut = new Int8Array(Math.max(128, maxL));
    this.countDp = new Float64Array((K + 1) * (L + 1));
    this.work = 0;
    this.budget = Infinity;
    this.nodes = 0;
  }

  // Exact DP line solve on line[0..L) against clue. Writes settled cells to
  // out. Returns false when no placement fits (a contradiction).
  solveLine(line, L, clue, out) {
    const k = clue.length;
    const eb = this.emptyBefore;
    const fb = this.filledBefore;
    // Scratch is reused across calls: cells this DP never writes must be reset.
    eb[0] = 0;
    fb[0] = 0;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    }
    const W1 = L + 1;
    const fwd = this.fwd;
    for (let i = 0; i <= L; i++) fwd[i] = fb[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      fwd[base] = 0; // column 0 of row j is never written by the loop below
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED ? 1 : 0;
        const s = i - len;
        if (!ok && s >= 0 && eb[i] - eb[s] === 0) {
          if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1 ? 1 : 0;
        }
        fwd[base + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    const W2 = L + 2;
    const bwd = this.bwd;
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = fb[L] - fb[i] === 0 ? 1 : 0;
    for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0; // blocks remain but no cells left
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1 ? 1 : 0;
        const e = i + len;
        if (!ok && e <= L && eb[e] - eb[i] === 0) {
          if (j === k - 1) ok = bwd[k * W2 + e] === 1 ? 1 : 0;
          else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1 ? 1 : 0;
        }
        bwd[base + i] = ok;
      }
    }
    const canEmpty = this.canEmpty;
    const fillMark = this.fillMark;
    for (let c = 0; c < L; c++) {
      canEmpty[c] = 0;
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    for (let c = 0; c <= L; c++) fillMark[c] = 0;
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      const prev = j * W1;
      for (let s = 0; s + len <= L; s++) {
        if (eb[s + len] - eb[s] !== 0) continue;
        let left;
        if (j === 0) left = fwd[s] === 1;
        else left = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        let right;
        if (j === k - 1) right = bwd[k * W2 + e] === 1;
        else right = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  // Line solving to a fixed point on grid (changed in place), from the dirty
  // lines given (all of them by default). Returns 'solved' | 'stuck' |
  // 'contradiction'. Stops at the work budget with 'stuck'.
  lineSolve(puzzle, grid, dirtyRows, dirtyCols) {
    const W = puzzle.width;
    const H = puzzle.height;
    const rows = puzzle.rows;
    const cols = puzzle.cols;
    const rowDirty = dirtyRows === null || dirtyRows === undefined ? new Uint8Array(H).fill(1) : dirtyRows;
    const colDirty = dirtyCols === null || dirtyCols === undefined ? new Uint8Array(W).fill(1) : dirtyCols;
    const rowBuf = this.lineBuf;
    const rowOut = this.lineOut;
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unknown = 0;
        for (let x = 0; x < W; x++) {
          rowBuf[x] = grid[y * W + x];
          if (rowBuf[x] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!this.solveLine(rowBuf, W, rows[y], rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (rowOut[x] !== rowBuf[x]) {
            grid[y * W + x] = rowOut[x];
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unknown = 0;
        for (let y = 0; y < H; y++) {
          rowBuf[y] = grid[y * W + x];
          if (rowBuf[y] === UNKNOWN) unknown++;
        }
        if (unknown === 0) continue;
        if (++this.work > this.budget) return 'stuck';
        if (!this.solveLine(rowBuf, H, cols[x], rowOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (rowOut[y] !== rowBuf[y]) {
            grid[y * W + x] = rowOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return verify(puzzle, grid) ? 'solved' : 'contradiction';
  }

  // Number of consistent placements of a line (capped at cap + 1). The count
  // is exact whenever the true count is at most cap.
  countPlacements(line, L, clue, cap) {
    const k = clue.length;
    const W1 = L + 1;
    const dp = this.countDp;
    const fb = this.filledBefore;
    fb[0] = 0;
    for (let i = 0; i < L; i++) fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    dp[0] = 1;
    for (let i = 1; i <= L; i++) dp[i] = fb[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      for (let i = 0; i <= L; i++) {
        let v = 0;
        if (i > 0 && line[i - 1] !== FILLED) v += dp[j * W1 + i - 1];
        const s = i - len;
        if (s >= 0) {
          let fits = true;
          for (let t = s; t < s + len; t++) {
            if (line[t] === EMPTY) {
              fits = false;
              break;
            }
          }
          if (fits) {
            if (j === 1) {
              if (fb[s] === 0) v += dp[s];
            } else if (s >= 1 && line[s - 1] !== FILLED) {
              v += dp[(j - 1) * W1 + s - 1];
            }
          }
        }
        dp[j * W1 + i] = v > cap ? cap + 1 : v;
      }
    }
    return dp[k * W1 + L];
  }

  // Every consistent placement of a line (arrays of 0 empty / 1 filled), up
  // to cap. Placements are built fresh from block starts, so backtracking
  // cannot leak a cell from one placement into the next.
  enumPlacements(line, L, clue, cap) {
    const k = clue.length;
    const out = [];
    const starts = new Int32Array(k);
    const rec = (j, pos) => {
      if (out.length > cap) return;
      if (j > 0 && line[pos - 1] === FILLED) return;
      if (j === k) {
        for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
        const pl = new Int8Array(L);
        for (let b = 0; b < k; b++) {
          for (let t = starts[b]; t < starts[b] + clue[b]; t++) pl[t] = 1;
        }
        out.push(pl);
        return;
      }
      const len = clue[j];
      let minRest = 0;
      for (let t = j + 1; t < k; t++) minRest += clue[t] + 1;
      for (let s = pos; s + len + minRest <= L; s++) {
        if (s > pos && line[s - 1] === FILLED) break;
        let ok = true;
        for (let t = pos; t < s; t++) {
          if (line[t] === FILLED) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
        for (let t = s; t < s + len; t++) {
          if (line[t] === EMPTY) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        starts[j] = s;
        rec(j + 1, s + len + 1);
        if (out.length > cap) return;
      }
    };
    rec(0, 0);
    return out;
  }

  // Line solving with one cell set, on a copy: the copy and its status.
  trial(puzzle, grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const W = puzzle.width;
    const H = puzzle.height;
    const dr = new Uint8Array(H);
    const dc = new Uint8Array(W);
    dr[Math.floor(cell / W)] = 1;
    dc[cell % W] = 1;
    const status = this.lineSolve(puzzle, g, dr, dc);
    return { grid: g, status };
  }

  // Probing to a fixed point, in place: line solving, then every unknown cell
  // tried both ways; a value that contradicts is ruled out, and the cells
  // both trials agree on are set. Returns the status. Every deduction is
  // forced, so stopping early at the work budget only weakens it.
  probe(puzzle, grid) {
    let r = this.lineSolve(puzzle, grid, null, null);
    if (r !== 'stuck' || this.work > this.budget) return r;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const a = this.trial(puzzle, grid, cell, FILLED);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        const b = this.trial(puzzle, grid, cell, EMPTY);
        if (this.work > this.budget) return 'stuck';
        if (b.status === 'solved' && a.status === 'contradiction') {
          grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') {
          grid.set(b.grid);
          changed = true;
        } else if (b.status === 'contradiction') {
          grid.set(a.grid);
          changed = true;
        } else {
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i];
              changed = true;
            }
          }
          if (changed) {
            r = this.lineSolve(puzzle, grid, null, null);
            if (r !== 'stuck') return r;
          }
        }
        if (changed) moved = true;
      }
    }
    return 'stuck';
  }

  // Pick the branch: the line with the fewest consistent placements (> 1),
  // and the first unknown cell of the line with the fewest unknown cells.
  branchChoice(puzzle, grid, placeCap) {
    const W = puzzle.width;
    const H = puzzle.height;
    const buf = this.lineBuf;
    let bestLine = null;
    let bestN = Infinity;
    let bestCell = -1;
    let bestCellN = Infinity;
    for (let y = 0; y < H; y++) {
      let unk = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        buf[x] = grid[y * W + x];
        if (buf[x] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * W + x;
        }
      }
      if (unk === 0) continue;
      if (unk < bestCellN) {
        bestCellN = unk;
        bestCell = first;
      }
      const n = this.countPlacements(buf, W, puzzle.rows[y], placeCap);
      if (n > 1 && n < bestN) {
        bestN = n;
        bestLine = { isRow: true, idx: y, n };
      }
    }
    for (let x = 0; x < W; x++) {
      let unk = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        buf[y] = grid[y * W + x];
        if (buf[y] === UNKNOWN) {
          unk++;
          if (first < 0) first = y * W + x;
        }
      }
      if (unk === 0) continue;
      if (unk < bestCellN) {
        bestCellN = unk;
        bestCell = first;
      }
      const n = this.countPlacements(buf, H, puzzle.cols[x], placeCap);
      if (n > 1 && n < bestN) {
        bestN = n;
        bestLine = { isRow: false, idx: x, n };
      }
    }
    return { bestLine, bestCell };
  }

  // Depth-first search for one solution of puzzle. Nodes shallower than
  // probeDepth settle by probing, deeper ones by line solving alone. Returns
  // the solved grid, or null when the budget ran out (exhausted = true) or
  // the tree was searched without one (exhausted = false; cannot happen for
  // a puzzle that has a solution, since every placement is tried).
  search(puzzle, budget, placeCap, probeDepth) {
    this.budget = budget;
    this.work = 0;
    this.nodes = 0;
    const self = this;
    let exhausted = false;
    const visit = (grid, depth) => {
      if (self.work > self.budget) {
        exhausted = true;
        return null;
      }
      self.nodes++;
      const status = depth < probeDepth ? self.probe(puzzle, grid) : self.lineSolve(puzzle, grid, null, null);
      if (self.work > self.budget) {
        exhausted = true;
        return null;
      }
      if (status === 'contradiction') return null;
      if (status === 'solved') return grid;
      const W = puzzle.width;
      const H = puzzle.height;
      const choice = self.branchChoice(puzzle, grid, placeCap);
      const bestLine = choice.bestLine;
      const bestCell = choice.bestCell;
      if (bestLine && bestLine.n <= placeCap) {
        const L = bestLine.isRow ? W : H;
        const clue = bestLine.isRow ? puzzle.rows[bestLine.idx] : puzzle.cols[bestLine.idx];
        const line = new Int8Array(L);
        if (bestLine.isRow) {
          for (let x = 0; x < W; x++) line[x] = grid[bestLine.idx * W + x];
        } else {
          for (let y = 0; y < H; y++) line[y] = grid[y * W + bestLine.idx];
        }
        const placements = self.enumPlacements(line, L, clue, placeCap);
        for (const pl of placements) {
          const g = grid.slice();
          if (bestLine.isRow) {
            for (let x = 0; x < W; x++) g[bestLine.idx * W + x] = pl[x] === 1 ? FILLED : EMPTY;
          } else {
            for (let y = 0; y < H; y++) g[y * W + bestLine.idx] = pl[y] === 1 ? FILLED : EMPTY;
          }
          const sol = visit(g, depth + 1);
          if (sol) return sol;
          if (self.work > self.budget) {
            exhausted = true;
            return null;
          }
        }
        return null;
      }
      // No line has few placements: branch on one cell of the line with the
      // fewest unknown cells.
      if (bestCell < 0) return null;
      for (const v of [FILLED, EMPTY]) {
        const g = grid.slice();
        g[bestCell] = v;
        const sol = visit(g, depth + 1);
        if (sol) return sol;
        if (self.work > self.budget) {
          exhausted = true;
          return null;
        }
      }
      return null;
    };
    const solution = visit(new Int8Array(puzzle.width * puzzle.height), 0);
    return { solution, work: this.work, nodes: this.nodes, exhausted };
  }
}

// Work budgets in line solves, by puzzle size (cells). Calibrated on the
// practice set: the small puzzles solve in under 1,000 line solves, the
// 44x43 one in 76,000, the 49x40 one in 9,000; the 60-70 ones do not finish
// inside any affordable budget, so they get a bounded share that still
// leaves a fresh (possibly easier) final draw a chance. A line solve costs
// tens of microseconds, so the whole set costs about 15 s of wall here and
// stays well inside the 60 s wall on a slower grader. Budgets are work
// counts, never the clock, so two executions write the same bytes.
function budgetFor(cells) {
  if (cells <= 700) return 20000;
  if (cells <= 1300) return 40000;
  if (cells <= 2500) return 150000;
  return 60000;
}
// Branch on a line's placements only while it has at most this many; probe
// at every node (probe depth is unbounded in practice: the search depth
// stays far below it).
const PLACE_CAP = 64;
const PROBE_DEPTH = 1000000;

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const parts = lines[0].split(' ');
  const width = Number(parts[0]);
  const height = Number(parts[1]);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR !== undefined && process.env.MAKEFUN_INPUT_DIR !== '' ? process.env.MAKEFUN_INPUT_DIR : '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR !== undefined && process.env.MAKEFUN_OUTPUT_DIR !== '' ? process.env.MAKEFUN_OUTPUT_DIR : '/output';

for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(Math.max(puzzle.width, puzzle.height));
  const budget = budgetFor(puzzle.width * puzzle.height);
  const r = solver.search(puzzle, budget, PLACE_CAP, PROBE_DEPTH);
  let grid;
  if (r.solution) {
    grid = r.solution;
  } else {
    // Budget out (or, in theory, no solution): answer the partial grid the
    // line solver settled, unknowns empty. Valid format, 0 points, answered.
    grid = new Int8Array(puzzle.width * puzzle.height);
    solver.work = 0;
    solver.budget = Infinity;
    solver.lineSolve(puzzle, grid, null, null);
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
