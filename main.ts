// Nonogram solver — entry for nonogram-solver-01-run-20261202.
// One program answers all 10 instances of a set in one run, deterministically
// (no clock, no randomness, no environment reads): all budgets are counted
// in line solves, never in wall time, so two executions write the same bytes.
//
// Method: exact DP line solving to a fixed point, then depth-first search
// that branches on whole lines (the line with the fewest consistent
// placements; each placement fixes the entire line), with a single-cell
// fallback when every line still has many placements. A bounded probe pass
// runs at the root of each puzzle. Any grid satisfying every clue counts,
// so the search stops at the first solution found.
//
// License: MIT (see LICENSE).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Cell states.
const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets (counted in line solves, deterministic). Calibrated so the
// whole set stays well inside the 60 s wall on the grader (1 CPU).
const BUDGET_SMALL = 40000; // 15-30 a side
const BUDGET_MED = 150000; // 40-50 a side (i005 needs ~93k: probe + search)
const BUDGET_LARGE = 60000; // 60-70 a side: probe ~30k, DFS the rest
const PROBE_RESERVE = 30000; // work always kept back from the probe for the search
const ENUM_CAP = 256; // most placements a branch line may have to enumerate
const COUNT_CAP = 100000; // placement-count cap (anything above is "many")

// ---------------------------------------------------------------- line DP
// Reusable scratch. Max line length 70, max blocks ~35. The tables are
// zeroed at the start of every use: they are shared across calls.
const MAXL = 70;
const MAXK = 36;
const fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const cnt = new Int32Array((MAXK + 1) * (MAXL + 1));
const prefE = new Int32Array(MAXL + 1);
const prefF = new Int32Array(MAXL + 1);
const canEmpty = new Uint8Array(MAXL);
const fillHit = new Int32Array(MAXL + 1);

// Fill the prefix sums and the boolean forward/backward DP tables for
// `line` (length L) against `clue`. Returns the block count k.
// fwd[j*(L+1)+i]: first j blocks fit in [0,i). bwd[j*(L+2)+i]: blocks
// j..k-1 fit in [i,L).
function computeTables(line, clue, L) {
  const k = clue.length;
  const W1 = L + 1;
  const W2 = L + 2;
  fwd.fill(0, 0, (k + 1) * W1);
  bwd.fill(0, 0, (k + 1) * W2);
  prefE[0] = 0;
  prefF[0] = 0;
  for (let i = 0; i <= L; i++) {
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1;
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return -1;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }
  return k;
}

/**
 * Exact line solve: `line` (length L) against `clue`. Writes forced cells
 * into `out`. Returns false on contradiction.
 */
function solveLine(line, clue, out, L) {
  const k = computeTables(line, clue, L);
  if (k < 0) return false;
  const W1 = L + 1;
  const W2 = L + 2;
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
      }
    }
  }
  for (let c = 0; c <= L; c++) fillHit[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (prefE[s + len] - prefE[s] !== 0) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillHit[s]++;
      fillHit[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillHit[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (line[c] === FILLED) { out[c] = FILLED; continue; }
    if (line[c] === EMPTY) { out[c] = EMPTY; continue; }
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

/** Capped count of consistent placements of `clue` on `line` (length L). */
function countPlacements(line, clue, L) {
  const k = clue.length;
  const W1 = L + 1;
  cnt.fill(0, 0, (k + 1) * W1);
  prefE[0] = 0;
  prefF[0] = 0;
  for (let i = 0; i <= L; i++) {
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const cap = (v) => (v > COUNT_CAP ? COUNT_CAP : v);
  for (let i = 0; i <= L; i++) cnt[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let v = line[i - 1] !== FILLED ? cnt[base + i - 1] : 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += cnt[s];
        else if (s >= 1 && line[s - 1] !== FILLED) v += cnt[prev + s - 1];
      }
      cnt[base + i] = cap(v);
    }
  }
  return cnt[k * W1 + L];
}

// ------------------------------------------------------------- propagation
/**
 * Line solving to a fixed point on `grid` (changed in place). Work is
 * counted in line solves against `budget` (shared with the caller).
 * Returns 'solved' | 'stuck' | 'contradiction'.
 */
function propagate(p, grid, st) {
  const { W, H, rows, cols } = p;
  const rowDirty = st.rowDirty;
  const colDirty = st.colDirty;
  const rowBuf = st.rowBuf;
  const rowOut = st.rowOut;
  const colBuf = st.colBuf;
  const colOut = st.colOut;
  for (;;) {
    let more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++st.work > st.budget) return 'stuck';
      if (!solveLine(rowBuf, rows[y], rowOut, W)) return 'contradiction';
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
      let unk = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++st.work > st.budget) return 'stuck';
      if (!solveLine(colBuf, cols[x], colOut, H)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
    if (!more) break;
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

/** Whether a fully assigned grid satisfies every clue. */
function verify(p, grid) {
  const { W, H, rows, cols } = p;
  for (let y = 0; y < H; y++) if (!lineMatches(grid, y * W, W, 1, rows[y])) return false;
  for (let x = 0; x < W; x++) if (!lineMatches(grid, x, H, W, cols[x])) return false;
  return true;
}

function lineMatches(grid, start, len, step, clue) {
  let bi = 0;
  let run = 0;
  for (let i = 0; i < len; i++) {
    if (grid[start + i * step] === FILLED) run++;
    else if (run > 0) {
      if (bi >= clue.length || clue[bi] !== run) return false;
      bi++;
      run = 0;
    }
  }
  if (run > 0) {
    if (bi >= clue.length || clue[bi] !== run) return false;
    bi++;
  }
  return bi === clue.length;
}

function dirtyAll(st, p) {
  st.rowDirty.fill(1);
  st.colDirty.fill(1);
}

// ------------------------------------------------------------------ probing
// Full probing (like the kit's probe, but with incremental trials): line
// solving, then each unknown cell tried both ways; a value that contradicts
// is ruled out, and cells both trials agree on are set; repeated until a
// full pass moves nothing. Trials propagate incrementally (only the changed
// cell's row and column start dirty), so each trial costs a few line solves.
// Bounded by the shared work budget.
function probeRoot(p, grid, st) {
  const { W, H } = p;
  let r = propagate(p, grid, st);
  if (r !== 'stuck') return r;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(p, grid, cell, FILLED, st);
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      const b = trial(p, grid, cell, EMPTY, st);
      if (b.status === 'solved') { grid.set(b.grid); return 'solved'; }
      if (st.work > st.budget) return 'stuck';
      if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        dirtyAll(st, p);
        const rr = propagate(p, grid, st);
        if (rr !== 'stuck') return rr;
        moved = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        dirtyAll(st, p);
        const rr = propagate(p, grid, st);
        if (rr !== 'stuck') return rr;
        moved = true;
      } else {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          dirtyAll(st, p);
          const rr = propagate(p, grid, st);
          if (rr !== 'stuck') return rr;
          moved = true;
        }
      }
      if (st.work > st.budget) return 'stuck';
    }
  }
  return 'stuck';
}

// One probe trial: set `cell` to `value` on a copy and propagate
// incrementally (only that cell's row and column start dirty).
function trial(p, grid, cell, value, st) {
  const { W } = p;
  const g = grid.slice();
  g[cell] = value;
  const s2 = freshState(p);
  s2.rowDirty.fill(0);
  s2.colDirty.fill(0);
  s2.rowDirty[(cell / W) | 0] = 1;
  s2.colDirty[cell % W] = 1;
  s2.budget = st.budget - st.work;
  const r = propagate(p, g, s2);
  st.work += s2.work;
  return { grid: g, status: r };
}

// ---------------------------------------------------------------------- DFS
// Branch on the line with the fewest consistent placements; enumerate its
// placements when there are few, else branch on one cell of the most
// constrained line. FILLED first (planted density is above one half).
function dfs(p, grid, st, depth) {
  st.nodes++;
  const r = propagate(p, grid, st);
  if (r !== 'stuck') return r === 'solved' ? grid : null;
  if (st.work > st.budget) return null;
  if (depth > st.maxDepth) st.maxDepth = depth;
  const { W, H, rows, cols } = p;
  const rowBuf = st.rowBuf;
  const colBuf = st.colBuf;
  // Branch line: the line with the fewest consistent placements. Counting
  // placements is O(k*L), so only count lines that are nearly determined
  // (few unknowns); the best branch line is almost always among them.
  let bestLine = null;
  for (let y = 0; y < H; y++) {
    let unk = 0;
    for (let x = 0; x < W; x++) {
      rowBuf[x] = grid[y * W + x];
      if (rowBuf[x] === UNKNOWN) unk++;
    }
    if (unk === 0) continue;
    if (unk > 20) continue;
    const c = countPlacements(rowBuf, rows[y], W);
    if (!bestLine || c < bestLine.count) bestLine = { isRow: true, idx: y, count: c, unk };
  }
  for (let x = 0; x < W; x++) {
    let unk = 0;
    for (let y = 0; y < H; y++) {
      colBuf[y] = grid[y * W + x];
      if (colBuf[y] === UNKNOWN) unk++;
    }
    if (unk === 0) continue;
    if (unk > 20) continue;
    const c = countPlacements(colBuf, cols[x], H);
    if (!bestLine || c < bestLine.count) bestLine = { isRow: false, idx: x, count: c, unk };
  }
  if (!bestLine) {
    // Every line still has many unknowns: branch on a cell of the most
    // constrained line (fewest unknowns).
    let cell = -1;
    let bu = Infinity;
    for (let y = 0; y < H; y++) {
      let unk = 0;
      let first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { unk++; if (first < 0) first = y * W + x; }
      if (unk > 0 && unk < bu) { bu = unk; cell = first; }
    }
    for (let x = 0; x < W; x++) {
      let unk = 0;
      let first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { unk++; if (first < 0) first = y * W + x; }
      if (unk > 0 && unk < bu) { bu = unk; cell = first; }
    }
    if (cell < 0) return null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const s2 = freshState(p);
      s2.work = st.work;
      s2.nodes = st.nodes;
      s2.maxDepth = st.maxDepth;
      s2.budget = st.budget;
      s2.rowDirty.fill(0);
      s2.colDirty.fill(0);
      s2.rowDirty[(cell / W) | 0] = 1;
      s2.colDirty[cell % W] = 1;
      const hit = dfs(p, g, s2, depth + 1);
      st.work = s2.work;
      st.nodes = s2.nodes;
      st.maxDepth = s2.maxDepth;
      if (hit) return hit;
      if (st.work > st.budget) return null;
    }
    return null;
  }
  if (bestLine.count <= ENUM_CAP && bestLine.count > 1) {
    const placements = [];
    enumeratePlacements(p, grid, bestLine, placements);
    for (const pl of placements) {
      const g = grid.slice();
      applyPlacement(g, p, bestLine, pl);
      const s2 = freshState(p);
      s2.work = st.work;
      s2.nodes = st.nodes;
      s2.maxDepth = st.maxDepth;
      s2.budget = st.budget;
      // Only the lines the placement touches can have changed: a placed
      // row dirties every column, a placed column every row.
      if (bestLine.isRow) s2.rowDirty.fill(0);
      else s2.colDirty.fill(0);
      const hit = dfs(p, g, s2, depth + 1);
      st.work = s2.work;
      st.nodes = s2.nodes;
      st.maxDepth = s2.maxDepth;
      if (hit) return hit;
      if (st.work > st.budget) return null;
    }
    return null;
  }
  // Fallback: one cell of the most constrained line.
  let cell = -1;
  if (bestLine.isRow) {
    const y = bestLine.idx;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { cell = y * W + x; break; }
  } else {
    const x = bestLine.idx;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { cell = y * W + x; break; }
  }
  if (cell < 0) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const s2 = freshState(p);
    s2.work = st.work;
    s2.nodes = st.nodes;
    s2.maxDepth = st.maxDepth;
    s2.budget = st.budget;
    // Only the branched cell's row and column can have changed.
    s2.rowDirty.fill(0);
    s2.colDirty.fill(0);
    s2.rowDirty[(cell / W) | 0] = 1;
    s2.colDirty[cell % W] = 1;
    const hit = dfs(p, g, s2, depth + 1);
    st.work = s2.work;
    st.nodes = s2.nodes;
    st.maxDepth = s2.maxDepth;
    if (hit) return hit;
    if (st.work > st.budget) return null;
  }
  return null;
}

// Enumerate the consistent placements of a line (as arrays of FILLED/EMPTY
// over its cells), up to ENUM_CAP, using the boolean DP tables.
function enumeratePlacements(p, grid, ln, out) {
  const { W, H, rows, cols } = p;
  const L = ln.isRow ? W : H;
  const clue = ln.isRow ? rows[ln.idx] : cols[ln.idx];
  const line = new Int8Array(L);
  for (let i = 0; i < L; i++) line[i] = ln.isRow ? grid[ln.idx * W + i] : grid[i * W + ln.idx];
  const k = computeTables(line, clue, L);
  if (k < 0) return;
  const W2 = L + 2;
  const pat = new Int8Array(L);
  const rec = (j, i) => {
    if (out.length >= ENUM_CAP) return;
    if (j === k) {
      for (let c = i; c < L; c++) pat[c] = EMPTY;
      out.push(pat.slice());
      return;
    }
    if (i >= L) return;
    // Cell i empty.
    if (line[i] !== FILLED && bwd[j * W2 + i + 1] === 1) {
      pat[i] = EMPTY;
      rec(j, i + 1);
    }
    // Block j starts at i.
    const len = clue[j];
    const e = i + len;
    if (e <= L && prefE[e] - prefE[i] === 0) {
      const ok = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (ok) {
        for (let c = i; c < e; c++) pat[c] = FILLED;
        if (j === k - 1) {
          for (let c = e; c < L; c++) pat[c] = EMPTY;
          out.push(pat.slice());
        } else {
          pat[e] = EMPTY;
          rec(j + 1, e + 1);
        }
      }
    }
  };
  rec(0, 0);
}

function applyPlacement(g, p, ln, pl) {
  const { W } = p;
  if (ln.isRow) {
    for (let x = 0; x < pl.length; x++) g[ln.idx * W + x] = pl[x];
  } else {
    for (let y = 0; y < pl.length; y++) g[y * W + ln.idx] = pl[y];
  }
}

function freshState(p) {
  const { W, H } = p;
  return {
    work: 0,
    nodes: 0,
    maxDepth: 0,
    budget: Infinity,
    rowDirty: new Uint8Array(H).fill(1),
    colDirty: new Uint8Array(W).fill(1),
    rowBuf: new Int8Array(W),
    rowOut: new Int8Array(W),
    colBuf: new Int8Array(H),
    colOut: new Int8Array(H),
  };
}

// --------------------------------------------------------------- top level
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    W: width,
    H: height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function solvePuzzle(p) {
  const size = Math.max(p.W, p.H);
  const budget = size <= 30 ? BUDGET_SMALL : size <= 50 ? BUDGET_MED : BUDGET_LARGE;
  const grid = new Int8Array(p.W * p.H);
  const st = freshState(p);
  st.budget = budget;
  let r = propagate(p, grid, st);
  if (r === 'solved') return { grid, solved: true, work: st.work, nodes: st.nodes, phase: 'propagate' };
  if (r === 'stuck') {
    // The probe gets a capped share of the budget; the search keeps the rest.
    st.budget = Math.max(10000, budget - PROBE_RESERVE);
    r = probeRoot(p, grid, st);
    st.budget = budget;
    if (r === 'solved') return { grid, solved: true, work: st.work, nodes: st.nodes, phase: 'probe' };
    if (r === 'stuck') {
      dirtyAll(st, p);
      const hit = dfs(p, grid, st, 0);
      if (hit) return { grid: hit, solved: true, work: st.work, nodes: st.nodes, phase: 'dfs', maxDepth: st.maxDepth };
    }
  }
  return { grid, solved: false, work: st.work, nodes: st.nodes, phase: 'failed', maxDepth: st.maxDepth };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.H; y++) {
    let row = '';
    for (let x = 0; x < p.W; x++) row += grid[y * p.W + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const p = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid, solved, work, nodes, phase, maxDepth } = solvePuzzle(p);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(p, grid));
  if (process.env.MAKEFUN_VERBOSE) console.error(id, solved ? 'solved' : 'unsolved', 'phase=' + phase, 'work=' + work, 'nodes=' + nodes, 'maxDepth=' + (maxDepth ?? 0));
}
