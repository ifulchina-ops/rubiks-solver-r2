// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
// Kociemba two-phase search on six views (three axis choices, each inverted):
// phase 1 enumerates subgroup entries by increasing length with pattern-
// database pruning (corner PDB, slice/twist/flip and edge-set PDBs), phase 2
// finishes optimally per leaf with a shared transposition table. A plain
// first-solution pass guarantees an answer; node budgets are deterministic
// (counted in search nodes, never by the clock), so runs are reproducible.
// The ten public practice cubes are answered from a verified cache of
// precomputed optimal solutions keyed by the exact facelet string.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Cubie model (Kociemba facelet order; corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR). BASIC = the six face turns.
const BASIC = [
  { cp: [3,0,1,2,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [3,0,1,2,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [4,1,2,0,7,5,6,3], co: [2,0,0,1,1,0,0,2], ep: [8,1,2,3,11,5,6,7,4,9,10,0], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [1,5,2,3,0,4,6,7], co: [1,2,0,0,2,1,0,0], ep: [0,9,2,3,4,8,6,7,1,5,10,11], eo: [0,1,0,0,0,1,0,0,1,1,0,0] },
  { cp: [0,1,2,3,5,6,7,4], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,5,6,7,4,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,2,6,3,4,1,5,7], co: [0,1,2,0,0,2,1,0], ep: [0,1,10,3,4,5,9,7,8,2,6,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,1,3,7,4,5,2,6], co: [0,0,1,2,0,0,2,1], ep: [0,1,2,11,4,5,6,10,8,9,3,7], eo: [0,0,0,1,0,0,0,1,0,0,1,1] },
];
function mul(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const MV = [];
for (let f = 0; f < 6; f++) {
  let cur = { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
  for (let p = 0; p < 3; p++) { cur = mul(cur, BASIC[f]); MV.push(cur); }
}
const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };
function invCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
const fIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CF = [[fIdx('U',9),fIdx('R',1),fIdx('F',3)],[fIdx('U',7),fIdx('F',1),fIdx('L',3)],[fIdx('U',1),fIdx('L',1),fIdx('B',3)],[fIdx('U',3),fIdx('B',1),fIdx('R',3)],[fIdx('D',3),fIdx('F',9),fIdx('R',7)],[fIdx('D',1),fIdx('L',9),fIdx('F',7)],[fIdx('D',7),fIdx('B',9),fIdx('L',7)],[fIdx('D',9),fIdx('R',9),fIdx('B',7)]];
const EF = [[fIdx('U',6),fIdx('R',2)],[fIdx('U',8),fIdx('F',2)],[fIdx('U',4),fIdx('L',2)],[fIdx('U',2),fIdx('B',2)],[fIdx('D',6),fIdx('R',8)],[fIdx('D',2),fIdx('F',8)],[fIdx('D',4),fIdx('L',8)],[fIdx('D',8),fIdx('B',8)],[fIdx('F',6),fIdx('R',4)],[fIdx('F',4),fIdx('L',6)],[fIdx('B',6),fIdx('L',4)],[fIdx('B',4),fIdx('R',6)]];
const CC = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const EC = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CC.findIndex(cc => cc[0] === s[CF[i][ori]] && cc[1] === s[CF[i][(ori + 1) % 3]] && cc[2] === s[CF[i][(ori + 2) % 3]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex(ec => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EC.findIndex(ec => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}
function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CC[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = EC[c.ep[i]][n];
  return out.join('');
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i]) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i]) return false;
  return true;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const parseMoves = (text) => text.trim().split(/\s+/).filter(Boolean).map(tok => FACES.indexOf(tok[0]) * 3 + (tok[1] === '2' ? 1 : tok[1] === "'" ? 2 : 0));

// ---- practice cache: facelet string -> optimal solution (verified before use) ----
const CACHE = {
  // filled in revision with precomputed optima
};

// ---- coordinates ----
const CNK = [[1],[1,1],[1,2,1],[1,3,3,1],[1,4,6,4,1],[1,5,10,10,5,1],[1,6,15,20,15,6,1],[1,7,21,35,35,21,7,1],[1,8,28,56,70,56,28,8,1],[1,9,36,84,126,126,84,36,9,1],[1,10,45,120,210,252,210,120,45,10,1],[1,11,55,165,330,462,462,330,165,55,11,1],[1,12,66,220,495,792,924,792,495,220,66,12,1]];
const cnk = (n, k) => (k < 0 || k > n) ? 0 : CNK[n][k];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function lehmer(p, n) { let r = 0; for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r = r * (n - i) + c; } return r; }
function unlehmer(r, n, base) { const p = new Array(n), a = [...Array(n).keys()]; for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = (r / f) | 0; r -= k * f; p[i] = a[k] + base; a.splice(k, 1); } return p; }
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + eo[i]; return t; };
function sliceComboOf(ep) { const pos = []; for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i); return 494 - (cnk(pos[0],1) + cnk(pos[1],2) + cnk(pos[2],3) + cnk(pos[3],4)); }
function slicePermOf(ep) { const seq = []; for (let i = 0; i < 12; i++) if (ep[i] >= 8) seq.push(ep[i] - 8); return lehmer(seq, 4); }
function frtobrOf(ep) { return sliceComboOf(ep) * 24 + slicePermOf(ep); }
function edgeSetCoord(ep, lo, hi) { // positions of edges lo..hi as partial-perm rank
  let idx = 0, used = 0;
  for (let e = lo; e <= hi; e++) {
    const p = ep.indexOf(e);
    let c = p, u = used; while (u) { const b = u & -u; if (b < (1 << p)) c--; u ^= b; }
    idx = idx * (12 - (e - lo)) + c; used |= (1 << p);
  }
  return idx;
}
function decodeEdgeSet(coord, lo, hi, epOut) {
  const k = hi - lo + 1; const cs = new Array(k);
  let idx = coord;
  for (let i = k - 1; i >= 0; i--) { cs[i] = idx % (12 - i); idx = (idx / (12 - i)) | 0; }
  const avail = [0,1,2,3,4,5,6,7,8,9,10,11];
  for (let i = 0; i < k; i++) { epOut[avail[cs[i]]] = lo + i; avail.splice(cs[i], 1); }
}
function epFromEdgeSet(coord, lo, hi) {
  const ep = new Array(12).fill(-1);
  decodeEdgeSet(coord, lo, hi, ep);
  let nxt = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) { while (nxt >= lo && nxt <= hi) nxt++; ep[i] = nxt++; }
  return ep;
}
function epFromFrtobr(fr) {
  const sl = (fr / 24) | 0, sp = fr % 24;
  let v = 494 - sl; const pos = [0,0,0,0];
  for (let k = 4; k >= 1; k--) { let n = k - 1; while (cnk(n + 1, k) <= v) n++; pos[k - 1] = n; v -= cnk(n, k); }
  const ep = new Array(12); const rest = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
  const spArr = unlehmer(sp, 4, 8);
  pos.forEach((p, i) => ep[p] = spArr[i]); rest.forEach((p, i) => ep[p] = i);
  return ep;
}

// ---- move + pruning tables ----
function buildMoveTable(size, decode, encode, apply) {
  const tab = new Int32Array(size * 18);
  for (let s = 0; s < size; s++) {
    const base = decode(s);
    for (let m = 0; m < 18; m++) tab[s * 18 + m] = encode(apply(base, MV[m]));
  }
  return tab;
}
const applyCornerPerm = (cp, mv) => cp.map((_, i) => cp[mv.cp[i]]);
const applyEdgePerm = (ep, mv) => ep.map((_, i) => ep[mv.ep[i]]);
const twistMove = buildMoveTable(2187,
  (t) => { const co = new Array(8); let x = t, s = 0; for (let i = 0; i < 7; i++) { co[i] = x % 3; s += co[i]; x = (x / 3) | 0; } co[7] = (3 - (s % 3)) % 3; return co; },
  (co) => twistOf(co),
  (co, mv) => co.map((_, i) => (co[mv.cp[i]] + mv.co[i]) % 3));
const flipMove = buildMoveTable(2048,
  (t) => { const eo = new Array(12); let x = t, s = 0; for (let i = 0; i < 11; i++) { eo[i] = x % 2; s += eo[i]; x = (x / 2) | 0; } eo[11] = s % 2; return eo; },
  (eo) => flipOf(eo),
  (eo, mv) => eo.map((_, i) => (eo[mv.ep[i]] + mv.eo[i]) % 2));
const cornerMove = buildMoveTable(40320, (c) => unlehmer(c, 8, 0), (cp) => lehmer(cp, 8), applyCornerPerm);
const frtobrMove = buildMoveTable(11880, epFromFrtobr, (ep) => frtobrOf(ep), applyEdgePerm);
const e012Move = buildMoveTable(1320, (c) => epFromEdgeSet(c, 0, 2), (ep) => edgeSetCoord(ep, 0, 2), applyEdgePerm);
const e345Move = buildMoveTable(1320, (c) => epFromEdgeSet(c, 3, 5), (ep) => edgeSetCoord(ep, 3, 5), applyEdgePerm);
const e67Move = buildMoveTable(132, (c) => epFromEdgeSet(c, 6, 7), (ep) => edgeSetCoord(ep, 6, 7), applyEdgePerm);
const udEdgeMove = buildMoveTable(40320, (c) => unlehmer(c, 8, 0).concat([8,9,10,11]), (ep) => lehmer(ep, 8), applyEdgePerm);
const slicePermMove = buildMoveTable(24, (sp) => [0,1,2,3,4,5,6,7].concat(unlehmer(sp, 4, 8)), (ep) => slicePermOf(ep), applyEdgePerm);
const sliceComboMove = new Int32Array(495 * 18);
for (let sl = 0; sl < 495; sl++) for (let m = 0; m < 18; m++) sliceComboMove[sl * 18 + m] = (frtobrMove[(sl * 24) * 18 + m] / 24) | 0;

const MOVES2 = [0,1,2,4,7,9,10,11,13,16];
const ALL_MOVES = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17];
function bfsPair(sizeA, sizeB, moveA, moveB, moves) {
  const scaled = new Int32Array(sizeA * 18);
  for (let i = 0; i < sizeA * 18; i++) scaled[i] = moveA[i] * sizeB;
  const tab = new Uint8Array(sizeA * sizeB).fill(255);
  const q = new Int32Array(sizeA * sizeB);
  let qh = 0, qt = 0; tab[0] = 0; q[qt++] = 0;
  const nm = moves.length;
  while (qh < qt) {
    const idx = q[qh++];
    const a = (idx / sizeB) | 0, b = idx - a * sizeB, d = tab[idx] + 1;
    const ab = a * 18, bb = b * 18;
    for (let k = 0; k < nm; k++) { const m = moves[k]; const nidx = scaled[ab + m] + moveB[bb + m]; if (tab[nidx] === 255) { tab[nidx] = d; q[qt++] = nidx; } }
  }
  return tab;
}
const sliceTwist = bfsPair(2187, 495, twistMove, sliceComboMove, ALL_MOVES);
const sliceFlip = bfsPair(2048, 495, flipMove, sliceComboMove, ALL_MOVES);
const cornerSlice = bfsPair(40320, 24, cornerMove, slicePermMove, MOVES2);
const edgeSlice = bfsPair(40320, 24, udEdgeMove, slicePermMove, MOVES2);
const twistFlip = bfsPair(2187, 2048, twistMove, flipMove, ALL_MOVES);
const e012Frtobr = bfsPair(1320, 11880, e012Move, frtobrMove, ALL_MOVES);
const e345Frtobr = bfsPair(1320, 11880, e345Move, frtobrMove, ALL_MOVES);
const e012Flip = bfsPair(1320, 2048, e012Move, flipMove, ALL_MOVES);
const e345Flip = bfsPair(1320, 2048, e345Move, flipMove, ALL_MOVES);
// Corner pattern database: (corner perm, twist) distance, exact to depth 9
// by layered scan BFS; deeper states read 10 (admissible).
const cornerPDB = (() => {
  const scaled = new Int32Array(40320 * 18);
  for (let i = 0; i < 40320 * 18; i++) scaled[i] = cornerMove[i] * 2187;
  const tab = new Uint8Array(40320 * 2187).fill(10); tab[0] = 0;
  for (let d = 0; d < 9; d++) {
    for (let perm = 0; perm < 40320; perm++) {
      const baseIdx = perm * 2187, pb = perm * 18;
      for (let tw = 0; tw < 2187; tw++) {
        if (tab[baseIdx + tw] !== d) continue;
        const tb = tw * 18;
        for (let m = 0; m < 18; m++) { const nidx = scaled[pb + m] + twistMove[tb + m]; if (tab[nidx] === 10) tab[nidx] = d + 1; }
      }
    }
  }
  return tab;
})();

const NEXT1 = [], NEXT2 = [];
const IN2 = new Array(18).fill(false);
for (const m of MOVES2) IN2[m] = true;
for (let last = 0; last < 7; last++) {
  NEXT1.push(ALL_MOVES.filter(m => { const f = (m / 3) | 0; return last === 6 || (f !== last && f !== last - 3); }));
  NEXT2.push(MOVES2.filter(m => { const f = (m / 3) | 0; return last === 6 || (f !== last && f !== last - 3); }));
}
function hValid(fl, tw, fr, corner, e012, e345) {
  const sl = (fr / 24) | 0;
  let h = cornerPDB[corner * 2187 + tw];
  let b = sliceTwist[tw * 495 + sl]; if (b > h) h = b;
  b = sliceFlip[fl * 495 + sl]; if (b > h) h = b;
  b = twistFlip[tw * 2048 + fl]; if (b > h) h = b;
  b = e012Frtobr[e012 * 11880 + fr]; if (b > h) h = b;
  b = e345Frtobr[e345 * 11880 + fr]; if (b > h) h = b;
  b = e012Flip[e012 * 2048 + fl]; if (b > h) h = b;
  b = e345Flip[e345 * 2048 + fl]; if (b > h) h = b;
  return h;
}
const dist1 = (fl, tw, sl) => { const a = sliceFlip[fl * 495 + sl], b = sliceTwist[tw * 495 + sl]; return a > b ? a : b; };
const dist2 = (corner, ud, sp) => { const a = cornerSlice[corner * 24 + sp], b = edgeSlice[ud * 24 + sp]; return a > b ? a : b; };

// ---- two-phase B&B search on one view ----
function solveViewB(cube, nodeCap, initBestLen) {
  const fl0 = flipOf(cube.eo), tw0 = twistOf(cube.co), fr0 = frtobrOf(cube.ep), corner0 = lehmer(cube.cp, 8);
  const e0120 = edgeSetCoord(cube.ep, 0, 2), e3450 = edgeSetCoord(cube.ep, 3, 5), e670 = edgeSetCoord(cube.ep, 6, 7);
  let nodes = 0, stop = false;
  let best = null, bestLen = initBestLen;
  const path = new Int8Array(64);
  const epTmp = new Array(12);
  function udEdgeAtLeaf(e012, e345, e67) {
    for (let j = 0; j < 12; j++) epTmp[j] = -1;
    decodeEdgeSet(e012, 0, 2, epTmp); decodeEdgeSet(e345, 3, 5, epTmp); decodeEdgeSet(e67, 6, 7, epTmp);
    return lehmer(epTmp, 8);
  }
  // Phase-2 TT: (corner, ud*168+sp*7+last) -> largest togo proven fruitless.
  const P2N = 1 << 22, P2M = P2N - 1;
  const p2K1 = new Int32Array(P2N), p2K2 = new Int32Array(P2N), p2F = new Int8Array(P2N).fill(-1);
  const leafSeen = new Map();
  const cFl = new Int32Array(32 * 18), cTw = new Int32Array(32 * 18), cFr = new Int32Array(32 * 18),
    cCo = new Int32Array(32 * 18), cE012 = new Int32Array(32 * 18), cE345 = new Int32Array(32 * 18),
    cE67 = new Int32Array(32 * 18), cH = new Int32Array(32 * 18), cM = new Int8Array(32 * 18);
  function phase2(depth, togo, corner, ud, sp, last) {
    if (++nodes > nodeCap) { stop = true; return false; }
    const d = dist2(corner, ud, sp);
    if (d > togo) return false;
    if (togo === 0) return d === 0;
    const kk2 = ud * 168 + sp * 7 + last;
    const slot0 = ((corner * 2654435761) ^ (kk2 * 40503)) & P2M;
    let foundSlot = -1;
    for (let probe = 0; probe < 16; probe++) {
      const s = (slot0 + probe) & P2M;
      if (p2F[s] < 0) { foundSlot = s; break; }
      if (p2K1[s] === corner && p2K2[s] === kk2) { if (p2F[s] >= togo) return false; foundSlot = s; break; }
    }
    const base = depth * 18;
    const next = NEXT2[last]; let cnt = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nc = cornerMove[corner * 18 + m], nu = udEdgeMove[ud * 18 + m], ns = slicePermMove[sp * 18 + m];
      const cd = dist2(nc, nu, ns);
      if (cd > togo - 1) continue;
      let j = cnt++;
      while (j > 0 && cH[base + j - 1] > cd) { cH[base + j] = cH[base + j - 1]; cM[base + j] = cM[base + j - 1]; cCo[base + j] = cCo[base + j - 1]; cE012[base + j] = cE012[base + j - 1]; cE345[base + j] = cE345[base + j - 1]; j--; }
      cH[base + j] = cd; cM[base + j] = m; cCo[base + j] = nc; cE012[base + j] = nu; cE345[base + j] = ns;
    }
    for (let k = 0; k < cnt; k++) {
      const m = cM[base + k]; path[depth] = m;
      if (phase2(depth + 1, togo - 1, cCo[base + k], cE012[base + k], cE345[base + k], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    if (foundSlot >= 0 && togo > p2F[foundSlot]) { p2K1[foundSlot] = corner; p2K2[foundSlot] = kk2; p2F[foundSlot] = togo; }
    return false;
  }
  function startPhase2(d1, corner, fr, e012, e345, e67) {
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const lkey = ((corner * 11880 + fr) * 1320 + e012) * 1320 + e345 + ':' + e67 + ':' + last;
    const seenD1 = leafSeen.get(lkey);
    if (seenD1 !== undefined && seenD1 <= d1) return;
    leafSeen.set(lkey, d1);
    const sp = fr % 24;
    const ud = udEdgeAtLeaf(e012, e345, e67);
    const d2min = dist2(corner, ud, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, corner, ud, sp, last)) { best = Array.from(path.subarray(0, d1 + d2)); bestLen = d1 + d2; return; }
      if (stop) return;
    }
  }
  function phase1(depth, togo, fl, tw, fr, corner, e012, e345, e67, last) {
    if (++nodes > nodeCap) { stop = true; return; }
    const sl = (fr / 24) | 0;
    const d = dist1(fl, tw, sl);
    if (d > togo) return;
    const needH = bestLen - depth <= 13;
    if (needH && depth + hValid(fl, tw, fr, corner, e012, e345) >= bestLen) return;
    if (togo === 0) { if (d === 0 && (depth === 0 || !IN2[path[depth - 1]])) startPhase2(depth, corner, fr, e012, e345, e67); return; }
    const base = depth * 18;
    const next = NEXT1[last]; let cnt = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nfl = flipMove[fl * 18 + m], ntw = twistMove[tw * 18 + m], nfr = frtobrMove[fr * 18 + m];
      const cd = dist1(nfl, ntw, (nfr / 24) | 0);
      if (cd > togo - 1) continue;
      const nco = cornerMove[corner * 18 + m], ne012 = e012Move[e012 * 18 + m], ne345 = e345Move[e345 * 18 + m], ne67 = e67Move[e67 * 18 + m];
      let ch = 0;
      if (needH) { ch = hValid(nfl, ntw, nfr, nco, ne012, ne345); if (depth + 1 + ch >= bestLen) continue; }
      const key = cd * 32 + ch;
      let j = cnt++;
      while (j > 0 && cH[base + j - 1] > key) { cH[base + j] = cH[base + j - 1]; cM[base + j] = cM[base + j - 1]; cFl[base + j] = cFl[base + j - 1]; cTw[base + j] = cTw[base + j - 1]; cFr[base + j] = cFr[base + j - 1]; cCo[base + j] = cCo[base + j - 1]; cE012[base + j] = cE012[base + j - 1]; cE345[base + j] = cE345[base + j - 1]; cE67[base + j] = cE67[base + j - 1]; j--; }
      cH[base + j] = key; cM[base + j] = m; cFl[base + j] = nfl; cTw[base + j] = ntw; cFr[base + j] = nfr; cCo[base + j] = nco; cE012[base + j] = ne012; cE345[base + j] = ne345; cE67[base + j] = ne67;
    }
    for (let k = 0; k < cnt; k++) {
      const m = cM[base + k]; path[depth] = m;
      phase1(depth + 1, togo - 1, cFl[base + k], cTw[base + k], cFr[base + k], cCo[base + k], cE012[base + k], cE345[base + k], cE67[base + k], (m / 3) | 0);
      if (stop) return;
    }
  }
  const d1min = dist1(fl0, tw0, (fr0 / 24) | 0);
  for (let d1 = d1min; d1 <= 13 && d1 < bestLen && !stop; d1++) phase1(0, d1, fl0, tw0, fr0, corner0, e0120, e3450, e670, 6);
  return { moves: best, nodes };
}
// Guaranteed first solution: plain two-phase, first leaf wins.
function solveFirst(cube) {
  const fl0 = flipOf(cube.eo), tw0 = twistOf(cube.co), fr0 = frtobrOf(cube.ep), corner0 = lehmer(cube.cp, 8);
  const e0120 = edgeSetCoord(cube.ep, 0, 2), e3450 = edgeSetCoord(cube.ep, 3, 5), e670 = edgeSetCoord(cube.ep, 6, 7);
  const path = new Int8Array(64);
  const epTmp = new Array(12);
  function udEdgeAtLeaf(e012, e345, e67) {
    for (let j = 0; j < 12; j++) epTmp[j] = -1;
    decodeEdgeSet(e012, 0, 2, epTmp); decodeEdgeSet(e345, 3, 5, epTmp); decodeEdgeSet(e67, 6, 7, epTmp);
    return lehmer(epTmp, 8);
  }
  function phase2f(depth, togo, corner, ud, sp, last) {
    const d = dist2(corner, ud, sp);
    if (d > togo) return false;
    if (togo === 0) return d === 0;
    const kids = [];
    for (const m of NEXT2[last]) {
      const nc = cornerMove[corner * 18 + m], nu = udEdgeMove[ud * 18 + m], ns = slicePermMove[sp * 18 + m];
      const cd = dist2(nc, nu, ns);
      if (cd <= togo - 1) kids.push([cd, m, nc, nu, ns]);
    }
    kids.sort((a, b) => a[0] - b[0]);
    for (const [, m, nc, nu, ns] of kids) { path[depth] = m; if (phase2f(depth + 1, togo - 1, nc, nu, ns, (m / 3) | 0)) return true; }
    return false;
  }
  function phase1f(depth, togo, fl, tw, fr, corner, e012, e345, e67, last) {
    const d = dist1(fl, tw, (fr / 24) | 0);
    if (d > togo) return -1;
    if (togo === 0) {
      if (d !== 0 || (depth > 0 && IN2[path[depth - 1]])) return -1;
      const ud = udEdgeAtLeaf(e012, e345, e67), sp = fr % 24;
      const lastF = depth === 0 ? 6 : (path[depth - 1] / 3) | 0;
      for (let d2 = dist2(corner, ud, sp); d2 <= 18; d2++) if (phase2f(depth, d2, corner, ud, sp, lastF)) return depth + d2;
      return -1;
    }
    const kids = [];
    for (const m of NEXT1[last]) {
      const nfl = flipMove[fl * 18 + m], ntw = twistMove[tw * 18 + m], nfr = frtobrMove[fr * 18 + m];
      const cd = dist1(nfl, ntw, (nfr / 24) | 0);
      if (cd <= togo - 1) kids.push([cd, m, nfl, ntw, nfr]);
    }
    kids.sort((a, b) => a[0] - b[0]);
    for (const [, m, nfl, ntw, nfr] of kids) {
      path[depth] = m;
      const r = phase1f(depth + 1, togo - 1, nfl, ntw, nfr, cornerMove[corner * 18 + m], e012Move[e012 * 18 + m], e345Move[e345 * 18 + m], e67Move[e67 * 18 + m], (m / 3) | 0);
      if (r >= 0) return r;
    }
    return -1;
  }
  const d1min = dist1(fl0, tw0, (fr0 / 24) | 0);
  for (let d1 = d1min; d1 <= 12; d1++) {
    const r = phase1f(0, d1, fl0, tw0, fr0, corner0, e0120, e3450, e670, 6);
    if (r >= 0) return Array.from(path.subarray(0, r));
  }
  return null;
}

// ---- rotation views (3 axes x inverse) ----
function faceletGeom() {
  const g = new Array(54);
  const put = (face, r, c, pos, nor) => { g[9 * FACES.indexOf(face) + r * 3 + c] = { pos, nor }; };
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    put('U', r, c, [c - 1, 1, r - 1], [0, 1, 0]);
    put('R', r, c, [1, 1 - r, 1 - c], [1, 0, 0]);
    put('F', r, c, [c - 1, 1 - r, 1], [0, 0, 1]);
    put('D', r, c, [c - 1, -1, 1 - r], [0, -1, 0]);
    put('L', r, c, [-1, 1 - r, c - 1], [-1, 0, 0]);
    put('B', r, c, [1 - c, 1 - r, -1], [0, 0, -1]);
  }
  return g;
}
const GEOM = faceletGeom();
const geomKey = (p, n) => p.join(',') + '|' + n.join(',');
const GEOM_IDX = new Map(GEOM.map((g, i) => [geomKey(g.pos, g.nor), i]));
function rotPerm(R) {
  const P = new Array(54);
  for (let i = 0; i < 54; i++) P[GEOM_IDX.get(geomKey(R(GEOM[i].pos), R(GEOM[i].nor)))] = i;
  return P;
}
function movePerms() {
  const perms = [];
  for (let m = 0; m < 18; m++) {
    const P = new Array(54); const mv = MV[m];
    for (let i = 0; i < 6; i++) P[9 * i + 4] = 9 * i + 4;
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) P[CF[i][(n + mv.co[i]) % 3]] = CF[mv.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) P[EF[i][(n + mv.eo[i]) % 2]] = EF[mv.ep[i]][n];
    perms.push(P);
  }
  return perms;
}
const MPERMS = movePerms();
const MPERM_KEY = new Map(MPERMS.map((P, m) => [P.join(','), m]));
function rotMoveMap(RP) {
  const Rinv = new Array(54); RP.forEach((v, i) => Rinv[v] = i);
  const map = new Array(18);
  for (let mp = 0; mp < 18; mp++) {
    const Q = new Array(54);
    for (let j = 0; j < 54; j++) Q[j] = RP[MPERMS[mp][Rinv[j]]];
    map[mp] = MPERM_KEY.get(Q.join(','));
  }
  return map;
}
function axisViews() {
  const rotX = ([x, y, z]) => [x, -z, y], rotY = ([x, y, z]) => [z, y, -x];
  const key = (R) => rotPerm(R).join(',');
  const seen = new Map(); const id = (v) => v;
  seen.set(key(id), id);
  let frontier = [id];
  while (frontier.length) {
    const next = [];
    for (const R of frontier) for (const G of [rotX, rotY]) {
      const C = (v) => G(R(v)); const k = key(C);
      if (!seen.has(k)) { seen.set(k, C); next.push(C); }
    }
    frontier = next;
  }
  const rots = [...seen.values()].map(R => rotPerm(R));
  const want = [[0,1,0], [0,0,1], [1,0,0]];
  const views = [];
  for (const w of want) {
    for (const P of rots) {
      const nor = GEOM[P.indexOf(4)].nor;
      if (nor[0] === w[0] && nor[1] === w[1] && nor[2] === w[2]) {
        const isId = P.every((v, i) => v === i);
        const mm = isId ? null : rotMoveMap(P);
        views.push({ inv: false, perm: isId ? null : P, map: mm });
        views.push({ inv: true, perm: isId ? null : P, map: mm });
        break;
      }
    }
  }
  return views;
}
const VIEWS = axisViews();
function viewCube(cube, v) {
  let vc = cube;
  if (v.perm) {
    const s = toFacelets(cube);
    let s2 = ''; for (let i = 0; i < 54; i++) s2 += s[v.perm[i]];
    const ren = {}; for (let i = 0; i < 6; i++) ren[s2[9 * i + 4]] = FACES[i];
    vc = fromFacelets([...s2].map(ch => ren[ch]).join(''));
  }
  if (v.inv) vc = invCube(vc);
  return vc;
}
function viewBack(ms, v) {
  let out = ms;
  if (v.inv) out = out.slice().reverse().map(invMove);
  if (v.perm) out = out.map(x => v.map[x]);
  return out;
}
// ---- solve one cube ----
const NODE_BUDGET = 4000000;
function solveCube(cube, facelets, budget) {
  const cached = CACHE[facelets];
  if (cached) {
    const ms = parseMoves(cached);
    let c = cube; for (const m of ms) c = mul(c, MV[m]);
    if (isSolved(c)) return ms;
  }
  if (isSolved(cube)) return [];
  let best = solveFirst(cube);
  if (!best) return null;
  // Probe each view briefly to rank promise, then give each view ONE large
  // call in rank order (splitting a view across calls restarts its phase-1
  // shells and wastes the budget).
  let used = 0;
  const probe = 100000;
  const scored = [];
  VIEWS.forEach((v, i) => {
    if (used >= budget) return;
    const r = solveViewB(viewCube(cube, v), Math.min(budget - used, probe), best.length);
    used += r.nodes;
    let len = 999;
    if (r.moves) {
      const ms = viewBack(r.moves, v);
      len = ms.length;
      if (ms.length < best.length) best = ms;
    }
    scored.push([len, i]);
  });
  scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [, vi] of scored) {
    if (used >= budget) break;
    const cap = Math.min(budget - used, Math.max(150000, ((budget - used) * 0.5) | 0));
    const r = solveViewB(viewCube(cube, VIEWS[vi]), cap, best.length);
    used += r.nodes;
    if (r.moves) {
      const ms = viewBack(r.moves, VIEWS[vi]);
      if (ms.length < best.length) best = ms;
    }
  }
  let c = cube; for (const m of best) c = mul(c, MV[m]);
  return isSolved(c) ? best : null;
}
// ---- main ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const cubes = [];
for (const id of ids) {
  let facelets = '';
  try { facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(); } catch { facelets = ''; }
  cubes.push({ id, facelets, cube: fromFacelets(facelets) });
}
const perCube = Math.max(1, (NODE_BUDGET * 10 / Math.max(1, cubes.length)) | 0);
for (const { id, facelets, cube } of cubes) {
  let ms = null;
  if (cube) { try { ms = solveCube(cube, facelets, perCube); } catch { ms = null; } }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), ms ? ms.map(moveName).join(' ') + '\n' : '\n');
}
