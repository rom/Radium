// The dreadnought hull: procedural generation, collision queries and
// rendering. The static deck is drawn once into chunk canvases (16 columns
// each) at the current resolution and cached; animated details (conduits,
// lights, engines, scorch marks) are drawn every frame on top.

import { T, ROWS, HULL_Y0, HULL_Y1, CHUNK_COLS, clamp } from '../config.js';
import { RNG, hash2 } from '../engine/rng.js';
import { t } from '../i18n.js';
import { shade, mix, rgba } from '../engine/color.js';

const BOW = 30;         // columns of tapered bow
const STERN = 12;       // columns of engine section
const CY0 = 40;         // chunk canvas covers y in [CY0, CY1]
const CY1 = 560;
const SIDE = 16;        // visible hull side thickness below the bottom edge

export class Hull {
  constructor(def, diff) {
    this.def = def;
    this.diff = diff;
    this.pal = def.palette;
    this.cols = def.length;
    this.L = this.cols * T;
    this.seed = def.seed;
    this.rng = new RNG(def.seed);
    this.insetTop = new Uint8Array(this.cols);
    this.insetBot = new Uint8Array(this.cols);
    this.solid = new Uint8Array(this.cols * ROWS);
    this.reserved = new Uint8Array(this.cols * ROWS); // no walls / targets
    this.walls = [];
    this.trenches = [];
    this.pipes = [];
    this.vents = [];
    this.grates = [];
    this.domes = [];
    this.labels = [];
    this.stripes = [];
    this.lights = [];
    this.spawns = [];       // {type, x, y}
    this.scorch = [];
    this.chunks = new Map(); // ci -> {canvas, scale}
    this.generate();
  }

  // ---------------------------------------------------------------- generation

  generate() {
    const r = this.rng;
    this.genSilhouette();
    this.genRunway();
    this.genDecor();
    this.genWalls();
    this.genSpawns();
    this.genLights();
    this.wallsSorted = this.walls.slice().sort((a, b) => (a.r1 * 2 + a.c0 * 0.05) - (b.r1 * 2 + b.c0 * 0.05));
    r.next();
  }

  genSilhouette() {
    const r = this.rng, n = this.cols;
    // bow: pointed, widening to the full band
    for (let c = 0; c < BOW && c < n; c++) {
      const t = c / BOW;
      const ins = Math.min(8, Math.round(8.2 * Math.pow(1 - t, 1.3)));
      this.insetTop[c] = ins;
      this.insetBot[c] = ins;
    }
    // middle: sections of different widths
    let c = BOW;
    while (c < n - STERN) {
      const len = r.int(16, 48);
      let it = r.pick([0, 0, 0, 1, 1, 2, 3]);
      let ib = r.chance(0.5) ? it : r.pick([0, 0, 0, 1, 1, 2, 3]);
      if (r.chance(0.12)) { it = r.int(3, 4); ib = r.int(0, 1); }
      for (let i = 0; i < len && c < n - STERN; i++, c++) {
        this.insetTop[c] = it;
        this.insetBot[c] = ib;
      }
    }
    // stern block
    for (let k = n - STERN; k < n; k++) {
      this.insetTop[k] = 1;
      this.insetBot[k] = 1;
    }
  }

  rowsAt(c) {
    c = clamp(c, 0, this.cols - 1);
    return [this.insetTop[c], ROWS - this.insetBot[c]];
  }

  idx(c, row) { return c * ROWS + row; }

  genRunway() {
    const len = 34;
    const c1 = this.cols - STERN - 4;
    const c0 = c1 - len;
    const r0 = 6, r1 = 11;
    // the runway section is always full width
    for (let c = c0 - 6; c < c1 + 2; c++) {
      this.insetTop[c] = Math.min(this.insetTop[c], 2);
      this.insetBot[c] = Math.min(this.insetBot[c], 2);
      for (let row = r0 - 1; row < r1 + 1; row++) this.reserved[this.idx(c, row)] = 1;
    }
    this.runway = { c0, c1, r0, r1, x0: c0 * T, x1: c1 * T, y0: HULL_Y0 + r0 * T, y1: HULL_Y0 + r1 * T, dir: 1 };
    this.stripes.push({ x0: (c0 - 4) * T, y0: HULL_Y0 + (r0 - 1) * T, x1: (c0 - 1) * T, y1: HULL_Y0 + (r1 + 1) * T });
  }

  genDecor() {
    const r = this.rng, n = this.cols;
    // conduit trenches carrying the glowing radium
    let c = BOW + r.int(2, 10);
    while (c < n - STERN - 50) {
      const len = r.int(10, 36);
      const [rt, rb] = this.rowsAt(c);
      const row = r.int(rt + 1, rb - 2);
      let ok = true;
      for (let k = c; k < c + len; k++) {
        const [a, b] = this.rowsAt(k);
        if (row <= a || row >= b - 1) ok = false;
      }
      if (ok) this.trenches.push({ x0: c * T + 6, x1: (c + len) * T - 6, y: HULL_Y0 + row * T + T / 2, row, c0: c, c1: c + len });
      c += len + r.int(8, 40);
    }
    // pipes
    c = BOW + r.int(0, 20);
    while (c < n - STERN - 10) {
      const len = r.int(6, 22);
      const [rt, rb] = this.rowsAt(c);
      let okA = true;
      for (let k = c; k < c + len; k++) { const [a] = this.rowsAt(k); if (a > rt) okA = false; }
      const top = r.chance(0.5);
      if (okA) this.pipes.push({ x0: c * T, x1: (c + len) * T, y: top ? HULL_Y0 + (rt + 1) * T - 2 : HULL_Y0 + (rb - 1) * T + 2, n: r.int(2, 4), top });
      c += len + r.int(10, 50);
    }
    // vents, grates and domes
    for (let i = 0; i < n / 9; i++) {
      const cc = r.int(BOW, n - STERN - 2);
      const [rt, rb] = this.rowsAt(cc);
      const row = r.int(rt, rb - 2);
      const kind = r.pick(['vent', 'vent', 'grate', 'dome']);
      if (kind === 'vent') this.vents.push({ x: cc * T + 4, y: HULL_Y0 + row * T + 6, w: T * r.int(1, 3) - 8, h: T - 12, ph: r.next() * 6 });
      else if (kind === 'grate') this.grates.push({ x: cc * T + 3, y: HULL_Y0 + row * T + 3, w: T * r.int(2, 4) - 6, h: T * 2 - 6 });
      else this.domes.push({ x: cc * T + T, y: HULL_Y0 + row * T + T, rad: r.range(10, 18) });
    }
    // painted registry markings
    const reg = 'RDN-' + String(this.def.number || 1).padStart(2, '0');
    for (let cc = BOW + 20; cc < n - STERN - 60; cc += r.int(70, 120)) {
      const [rt, rb] = this.rowsAt(cc);
      this.labels.push({ x: cc * T, y: HULL_Y0 + ((rt + rb) / 2) * T, text: r.chance(0.5) ? reg : this.def.name, size: r.pick([30, 40, 52]) });
    }
    // hazard stripes along the bow
    this.stripes.push({ x0: (BOW - 4) * T, y0: HULL_Y0 + 2 * T, x1: (BOW - 2) * T, y1: HULL_Y1 - 2 * T });
  }

  free(c, row) {
    if (c < 0 || c >= this.cols || row < 0 || row >= ROWS) return true;
    return !this.solid[this.idx(c, row)];
  }

  placeWall(c0, r0, c1, r1, h) {
    for (let c = c0; c < c1; c++) for (let row = r0; row < r1; row++) this.solid[this.idx(c, row)] = 1;
    this.walls.push({ c0, r0, c1, r1, h, x0: c0 * T, y0: HULL_Y0 + r0 * T, x1: c1 * T, y1: HULL_Y0 + r1 * T, seed: (c0 * 31 + r0 * 7) | 0 });
  }

  canPlace(c0, r0, c1, r1) {
    for (let c = c0 - 1; c < c1 + 1; c++) {
      if (c < BOW - 2 || c >= this.cols - STERN) return false;
      const [a, b] = this.rowsAt(c);
      for (let row = r0; row < r1; row++) {
        if (row < a || row >= b) return false;
        if (this.reserved[this.idx(c, row)]) return false;
      }
    }
    return true;
  }

  genWalls() {
    const r = this.rng, d = this.diff, def = this.def;
    const gapMin = Math.max(2, d.gapMin);
    const density = def.walls * (0.85 + 0.15 * d.waveSize);
    const loop = def.loop || 0;
    const spans = [[BOW + 4, this.runway.c0 - 10], [this.runway.c1 + 3, this.cols - STERN - 2]];
    for (const [start, end] of spans) {
      let c = start + r.int(2, 8);
      while (c < end - 4) {
        const room = end - c;
        const kind = r.pick(['fence', 'fence', 'slalom', 'towers', 'bastion', 'gate', 'pylons', 'fence']);
        const used = this.pattern(kind, c, Math.min(room, 30), gapMin, d.narrow + loop * 0.1);
        c += Math.max(used, 1) + Math.round(r.int(7, 16) / density);
      }
    }
  }

  // Places one obstacle pattern starting at column c; returns its width.
  pattern(kind, c, room, gapMin, narrowChance) {
    const r = this.rng;
    const [rt, rb] = this.span(c, Math.min(room, 8));
    const rows = rb - rt;
    if (rows < gapMin + 3) return 4;
    const fence = (cc, w, gaps, h) => {
      if (!this.canPlace(cc, rt, cc + w, rb)) return false;
      let row = rt;
      const sorted = gaps.slice().sort((a, b) => a[0] - b[0]);
      for (const [g0, g1] of sorted) {
        if (g0 > row) this.placeWall(cc, row, cc + w, g0, h);
        row = g1;
      }
      if (row < rb) this.placeWall(cc, row, cc + w, rb, h);
      return true;
    };
    switch (kind) {
      case 'fence': {
        const w = r.int(1, 2);
        const narrow = r.chance(narrowChance);
        const g = narrow ? 1 : gapMin + r.int(0, 1);
        const gaps = [];
        const g0 = r.int(rt + 1, rb - g - 1);
        gaps.push([g0, g0 + g]);
        if (!narrow && rows > 12 && r.chance(0.5)) {
          const g2 = g0 < (rt + rb) / 2 ? r.int(g0 + g + 3, rb - g) : r.int(rt, Math.max(rt, g0 - g - 3));
          if (g2 + g <= rb && (g2 >= g0 + g + 2 || g2 + g <= g0 - 2)) gaps.push([g2, g2 + g]);
        }
        if (narrow) this.narrowGaps = (this.narrowGaps || 0) + 1;
        return fence(c, w, gaps, r.int(1, 3)) ? w : 2;
      }
      case 'slalom': {
        const count = r.int(3, 5);
        const step = r.int(4, 6);
        if (count * step > room) return 4;
        const g = gapMin + 1;
        for (let i = 0; i < count; i++) {
          const atTop = i % 2 === 0;
          const g0 = atTop ? rt + 1 : rb - g - 1;
          fence(c + i * step, 1, [[g0, g0 + g]], 2);
        }
        return count * step;
      }
      case 'towers': {
        const w = r.int(8, 14);
        if (w > room) return 4;
        const n = r.int(3, 6);
        for (let i = 0; i < n; i++) {
          const s = r.int(1, 2);
          const cc = c + r.int(0, w - s);
          const row = r.int(rt, rb - s);
          if (!this.canPlace(cc, row, cc + s, row + s)) continue;
          // keep a free run of gapMin+1 rows in every column it touches
          this.placeWall(cc, row, cc + s, row + s, r.int(1, 3));
          if (!this.columnsPassable(cc - 1, cc + s + 1, gapMin + 1)) this.removeLastWall();
        }
        return w;
      }
      case 'bastion': {
        const w = r.int(3, 6);
        const h = r.int(4, Math.max(4, rows - gapMin - 3));
        const where = r.pick(['top', 'bottom', 'mid']);
        let r0 = where === 'top' ? rt : where === 'bottom' ? rb - h : r.int(rt + gapMin + 1, Math.max(rt + gapMin + 1, rb - h - gapMin - 1));
        if (where === 'mid' && rows - h < gapMin * 2 + 2) r0 = rt;
        if (!this.canPlace(c, r0, c + w, r0 + h)) return 3;
        this.placeWall(c, r0, c + w, r0 + h, 3);
        if (!this.columnsPassable(c, c + w, gapMin + 1)) { this.removeLastWall(); return 3; }
        return w;
      }
      case 'gate': {
        const w = r.int(3, 6);
        const g = gapMin + 1;
        const g0 = r.int(rt + 2, rb - g - 2);
        if (!this.canPlace(c, rt, c + w, rb)) return 3;
        this.placeWall(c, rt, c + w, g0, 2);
        this.placeWall(c, g0 + g, c + w, rb, 2);
        return w;
      }
      case 'pylons': {
        const n = r.int(3, 6);
        const row = r.int(rt + 1, rb - 2);
        for (let i = 0; i < n; i++) {
          const cc = c + i * 3;
          if (cc >= c + room) break;
          if (this.canPlace(cc, row, cc + 1, row + 1)) this.placeWall(cc, row, cc + 1, row + 1, r.int(1, 3));
        }
        return n * 3;
      }
    }
    return 4;
  }

  removeLastWall() {
    const w = this.walls.pop();
    for (let c = w.c0; c < w.c1; c++) for (let row = w.r0; row < w.r1; row++) this.solid[this.idx(c, row)] = 0;
  }

  // smallest common hull span over cols [c, c+w)
  span(c, w) {
    let a = 0, b = ROWS;
    for (let k = c; k < c + w; k++) {
      const [x, y] = this.rowsAt(k);
      a = Math.max(a, x);
      b = Math.min(b, y);
    }
    return [a, b];
  }

  // every column in [c0, c1) keeps a free vertical run of at least `need`
  // rows (counting space outside the hull as free)
  columnsPassable(c0, c1, need) {
    for (let c = c0; c < c1; c++) {
      if (c < 0 || c >= this.cols) continue;
      let run = 0, best = 0;
      for (let row = 0; row < ROWS; row++) {
        if (this.free(c, row)) { run++; best = Math.max(best, run); } else run = 0;
      }
      if (best < need) return false;
    }
    return true;
  }

  // a random free deck cell (2x2 tiles) away from walls
  findPad(c0, c1, tries = 40) {
    const r = this.rng;
    for (let i = 0; i < tries; i++) {
      const c = r.int(Math.max(c0, BOW + 2), Math.min(c1, this.cols - STERN - 3));
      const [rt, rb] = this.rowsAt(c);
      const [rt2, rb2] = this.rowsAt(c + 1);
      const a = Math.max(rt, rt2), b = Math.min(rb, rb2);
      if (b - a < 4) continue;
      const row = r.int(a + 1, b - 3);
      let ok = true;
      for (let cc = c - 1; cc <= c + 2 && ok; cc++) {
        for (let rr = row - 1; rr <= row + 2; rr++) {
          if (!this.free(cc, rr) || (cc >= 0 && cc < this.cols && rr >= 0 && rr < ROWS && this.reserved[this.idx(cc, rr)])) { ok = false; break; }
        }
      }
      if (!ok) continue;
      for (let cc = c; cc <= c + 1; cc++) for (let rr = row; rr <= row + 1; rr++) this.reserved[this.idx(cc, rr)] = 1;
      return { x: (c + 1) * T, y: HULL_Y0 + (row + 1) * T };
    }
    return null;
  }

  genSpawns() {
    const def = this.def, loop = def.loop || 0;
    const start = BOW + 6, end = this.runway.c0 - 4;
    const spread = (type, count) => {
      const seg = (end - start) / count;
      for (let i = 0; i < count; i++) {
        const p = this.findPad(Math.floor(start + i * seg), Math.floor(start + (i + 1) * seg));
        if (p) this.spawns.push({ type, ...p });
      }
    };
    spread('core', def.cores);
    spread('turret', def.turrets + loop * 2);
    spread('mineport', def.mines + loop);
    const kinds = ['tank', 'tank', 'dish', 'silo', 'gen'];
    for (let i = 0; i < def.targets; i++) {
      const p = this.findPad(start, this.cols - STERN - 2, 20);
      if (p) this.spawns.push({ type: this.rng.pick(kinds), ...p });
    }
  }

  genLights() {
    const r = this.rng;
    for (let c = 4; c < this.cols - 2; c += r.int(5, 9)) {
      const [rt, rb] = this.rowsAt(c);
      this.lights.push({ x: c * T + T / 2, y: HULL_Y0 + rt * T + 7, ph: r.next(), col: r.chance(0.7) ? 'glow' : 'accent' });
      this.lights.push({ x: c * T + T / 2, y: HULL_Y0 + rb * T - 7, ph: r.next(), col: r.chance(0.7) ? 'glow' : 'accent' });
    }
  }

  // ---------------------------------------------------------------- queries

  solidAt(x, y) {
    const c = Math.floor(x / T), row = Math.floor((y - HULL_Y0) / T);
    if (c < 0 || c >= this.cols || row < 0 || row >= ROWS) return false;
    return this.solid[c * ROWS + row] === 1;
  }

  boxHits(x0, y0, x1, y1) {
    const c0 = Math.max(0, Math.floor(x0 / T)), c1 = Math.min(this.cols - 1, Math.floor(x1 / T));
    const r0 = Math.max(0, Math.floor((y0 - HULL_Y0) / T)), r1 = Math.min(ROWS - 1, Math.floor((y1 - HULL_Y0) / T));
    for (let c = c0; c <= c1; c++) {
      const base = c * ROWS;
      for (let row = r0; row <= r1; row++) if (this.solid[base + row]) return true;
    }
    return false;
  }

  // is (x, y) over the deck?
  onDeck(x, y) {
    const c = Math.floor(x / T);
    if (c < 0 || c >= this.cols) return false;
    const row = (y - HULL_Y0) / T;
    return row >= this.insetTop[c] && row < ROWS - this.insetBot[c];
  }

  // free rows in column c as [row0,row1) runs, for the autopilot
  freeRuns(c) {
    const runs = [];
    let s = -1;
    for (let row = 0; row <= ROWS; row++) {
      const f = row < ROWS && this.free(c, row);
      if (f && s < 0) s = row;
      if (!f && s >= 0) { runs.push([s, row]); s = -1; }
    }
    return runs;
  }

  // ---------------------------------------------------------------- outline

  // chamfered outline points (top edge left->right, then bottom edge
  // right->left) for columns [c0, c1)
  outline(c0, c1, dy = 0) {
    c0 = Math.max(0, c0); c1 = Math.min(this.cols, c1);
    const top = [], bot = [];
    for (let c = c0; c < c1; c++) {
      const yt = HULL_Y0 + this.insetTop[c] * T, yb = HULL_Y1 - this.insetBot[c] * T + dy;
      if (c < BOW) {
        // smooth taper at the bow
        const t = c / BOW, ins = 8.2 * Math.pow(1 - t, 1.3);
        top.push([c * T, HULL_Y0 + ins * T]);
        bot.push([c * T, HULL_Y1 - ins * T + dy]);
        continue;
      }
      top.push([c * T, yt], [(c + 1) * T, yt]);
      bot.push([c * T, yb], [(c + 1) * T, yb]);
    }
    const ch = (pts) => chamfer(dedupe(pts), 9);
    const t = ch(top), b = ch(bot).reverse();
    const pts = t.concat(b);
    // round the bow tip and square the stern
    return pts;
  }

  tracePath(ctx, c0, c1, dy = 0) {
    const pts = this.outline(c0, c1, dy);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  // ---------------------------------------------------------------- chunks

  chunkCount() { return Math.ceil(this.cols / CHUNK_COLS); }

  dropChunks() { this.chunks.clear(); }

  getChunk(ci, scale) {
    let ch = this.chunks.get(ci);
    if (ch && ch.scale === scale) return ch;
    ch = { canvas: this.renderChunk(ci, scale), scale, x0: ci * CHUNK_COLS * T, y0: CY0 };
    this.chunks.set(ci, ch);
    // keep the cache bounded
    if (this.chunks.size > 14) {
      let far = null, fd = -1;
      for (const k of this.chunks.keys()) {
        const dd = Math.abs(k - ci);
        if (dd > fd) { fd = dd; far = k; }
      }
      this.chunks.delete(far);
    }
    return ch;
  }

  hasChunk(ci, scale) {
    const ch = this.chunks.get(ci);
    return !!(ch && ch.scale === scale);
  }

  renderChunk(ci, scale) {
    const c0 = ci * CHUNK_COLS, c1 = Math.min(this.cols, c0 + CHUNK_COLS);
    const x0 = c0 * T, x1 = c1 * T;
    const w = (x1 - x0), h = CY1 - CY0;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(w * scale);
    cv.height = Math.ceil(h * scale);
    const ctx = cv.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -CY0 * scale);
    ctx.lineJoin = 'round';
    const pal = this.pal;
    const cA = c0 - 3, cB = c1 + 3;

    // hull side (thickness), seen below the bottom edge
    this.tracePath(ctx, cA, cB, SIDE);
    let g = ctx.createLinearGradient(0, HULL_Y1 - 30, 0, HULL_Y1 + SIDE);
    g.addColorStop(0, shade(pal.deck, -0.55));
    g.addColorStop(1, shade(pal.deck, -0.8));
    ctx.fillStyle = g;
    ctx.fill();
    // portholes in the side
    ctx.fillStyle = rgba(pal.glow, 0.55);
    for (let c = c0; c < c1; c++) {
      if (hash2(c, 99, this.seed) < 0.55) continue;
      const yb = HULL_Y1 - this.insetBot[c] * T;
      for (let k = 0; k < 3; k++) ctx.fillRect(c * T + 3 + k * 7, yb + 6, 3, 2);
    }

    // deck
    ctx.save();
    this.tracePath(ctx, cA, cB);
    g = ctx.createLinearGradient(0, HULL_Y0, 0, HULL_Y1);
    g.addColorStop(0, shade(pal.deck, 0.1));
    g.addColorStop(0.5, pal.deck);
    g.addColorStop(1, shade(pal.deck, -0.18));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.clip();
    this.drawPlates(ctx, c0, c1);
    this.drawStatic(ctx, x0 - 200, x1 + 200);
    this.drawNoise(ctx, x0, x1);
    // wall shadows fall on the deck only
    for (const wl of this.wallsSorted) {
      if (wl.x1 + 80 < x0 || wl.x0 - 40 > x1) continue;
      this.drawWallShadow(ctx, wl);
    }
    ctx.restore();

    // rim: highlight on the upper edge, glow trim inset
    this.tracePath(ctx, cA, cB);
    ctx.lineWidth = 2;
    ctx.strokeStyle = shade(pal.trim, 0.35);
    ctx.stroke();
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1;
    ctx.strokeStyle = pal.glow;
    ctx.setLineDash([2, 6]);
    this.traceInset(ctx, cA, cB, 7);
    ctx.stroke();
    ctx.restore();

    // tall structures
    for (const wl of this.wallsSorted) {
      if (wl.x1 + 40 < x0 || wl.x0 - 40 > x1) continue;
      this.drawWall(ctx, wl);
    }
    return cv;
  }

  traceInset(ctx, c0, c1, d) {
    c0 = Math.max(0, c0); c1 = Math.min(this.cols, c1);
    ctx.beginPath();
    for (const edge of [0, 1]) {
      let started = false;
      for (let c = c0; c < c1; c++) {
        const y = edge === 0 ? HULL_Y0 + this.insetTop[c] * T + d : HULL_Y1 - this.insetBot[c] * T - d;
        if (!started) { ctx.moveTo(c * T, y); started = true; } else ctx.lineTo(c * T, y);
        ctx.lineTo((c + 1) * T, y);
      }
    }
  }

  drawPlates(ctx, c0, c1) {
    const pal = this.pal, s = this.seed;
    const PW = 4, PH = 3;
    const bc0 = Math.floor(c0 / PW) - 1, bc1 = Math.ceil(c1 / PW) + 1;
    for (let bc = bc0; bc < bc1; bc++) {
      for (let br = 0; br < Math.ceil(ROWS / PH); br++) {
        const off = (bc & 1) ? 1 : 0; // staggered rows
        const x = bc * PW * T, y = HULL_Y0 + (br * PH - off) * T;
        const w = PW * T, h = PH * T;
        const hv = hash2(bc, br, s);
        const base = hv < 0.5 ? pal.deck : pal.deck2;
        ctx.fillStyle = shade(base, (hash2(bc, br, s + 1) - 0.5) * 0.12);
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        // bevel
        ctx.fillStyle = rgba('#ffffff', 0.05);
        ctx.fillRect(x + 1, y + 1, w - 2, 1.5);
        ctx.fillRect(x + 1, y + 1, 1.5, h - 2);
        ctx.fillStyle = rgba('#000000', 0.28);
        ctx.fillRect(x + 1, y + h - 2, w - 2, 1.5);
        ctx.fillRect(x + w - 2, y + 1, 1.5, h - 2);
        this.plateDetail(ctx, x, y, w, h, hash2(bc, br, s + 7), bc, br);
      }
    }
    // seams on the tile grid, very faint
    ctx.strokeStyle = rgba(pal.trim, 0.12);
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let c = c0; c <= c1; c++) { ctx.moveTo(c * T, HULL_Y0); ctx.lineTo(c * T, HULL_Y1); }
    ctx.stroke();
  }

  plateDetail(ctx, x, y, w, h, v, bc, br) {
    const pal = this.pal;
    const cx = x + w / 2, cy = y + h / 2;
    ctx.save();
    if (v < 0.16) {
      // hexagon grille
      ctx.strokeStyle = rgba(pal.trim, 0.35);
      ctx.lineWidth = 0.8;
      const r = 5;
      for (let yy = y + 10; yy < y + h - 8; yy += r * 1.5) {
        for (let xx = x + 10 + ((Math.round((yy - y) / (r * 1.5)) & 1) ? r * 0.87 : 0); xx < x + w - 8; xx += r * 1.74) {
          ctx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = Math.PI / 6 + k * Math.PI / 3;
            const px = xx + Math.cos(a) * r, py = yy + Math.sin(a) * r;
            if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        }
      }
    } else if (v < 0.3) {
      // cooling slots
      ctx.fillStyle = rgba('#000000', 0.35);
      for (let k = 0; k < 6; k++) roundRect(ctx, x + 14, y + 10 + k * 9, w - 28, 3.5, 1.7), ctx.fill();
      ctx.fillStyle = rgba('#ffffff', 0.05);
      for (let k = 0; k < 6; k++) ctx.fillRect(x + 14, y + 14 + k * 9, w - 28, 0.8);
    } else if (v < 0.4) {
      // circular hatch
      const r = Math.min(w, h) * 0.3;
      let g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
      g.addColorStop(0, shade(pal.deck, 0.18));
      g.addColorStop(1, shade(pal.deck, -0.25));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = rgba('#000000', 0.45); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.strokeStyle = rgba(pal.trim, 0.5); ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - r * 0.7, cy); ctx.lineTo(cx + r * 0.7, cy); ctx.stroke();
    } else if (v < 0.5) {
      // inset sub-panels
      ctx.strokeStyle = rgba('#000000', 0.3);
      ctx.lineWidth = 1;
      roundRect(ctx, x + 8, y + 8, w / 2 - 12, h - 16, 3); ctx.stroke();
      roundRect(ctx, x + w / 2 + 4, y + 8, w / 2 - 12, h - 16, 3); ctx.stroke();
      ctx.strokeStyle = rgba('#ffffff', 0.05);
      roundRect(ctx, x + 9, y + 9, w / 2 - 12, h - 16, 3); ctx.stroke();
    } else if (v < 0.56) {
      // diagonal walkway stripes
      ctx.beginPath(); ctx.rect(x + 6, y + h / 2 - 7, w - 12, 14); ctx.clip();
      ctx.fillStyle = rgba(pal.accent, 0.22);
      for (let k = -2; k < w / 10 + 2; k++) {
        ctx.beginPath();
        ctx.moveTo(x + k * 10, y + h / 2 + 7); ctx.lineTo(x + k * 10 + 5, y + h / 2 + 7);
        ctx.lineTo(x + k * 10 + 19, y + h / 2 - 7); ctx.lineTo(x + k * 10 + 14, y + h / 2 - 7);
        ctx.fill();
      }
    } else if (v < 0.64) {
      // small panel number
      ctx.fillStyle = rgba(pal.trim, 0.45);
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.fillText(String.fromCharCode(65 + ((bc * 7 + br) & 15)) + '-' + (((bc * 13 + br * 3) & 63) + 10), x + 7, y + 15);
      ctx.fillRect(x + 7, y + 18, 18, 1);
    } else if (v < 0.7) {
      // access points (little lit squares)
      ctx.fillStyle = rgba(pal.glow, 0.35);
      ctx.fillRect(x + w - 16, y + 8, 6, 3);
      ctx.fillStyle = rgba('#000000', 0.4);
      ctx.fillRect(x + w - 16, y + 13, 6, 3);
    }
    ctx.restore();
  }

  drawNoise(ctx, x0, x1) {
    if (!Hull.noise) {
      const n = document.createElement('canvas');
      n.width = n.height = 128;
      const c = n.getContext('2d');
      const img = c.createImageData(128, 128);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      c.putImageData(img, 0, 0);
      Hull.noise = n;
    }
    const p = ctx.createPattern(Hull.noise, 'repeat');
    ctx.save();
    ctx.globalAlpha = 0.045;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = p;
    ctx.fillRect(x0, HULL_Y0, x1 - x0, HULL_Y1 - HULL_Y0);
    ctx.restore();
  }

  drawStatic(ctx, x0, x1) {
    const pal = this.pal;
    const inX = (a, b) => b >= x0 && a <= x1;
    // painted markings
    for (const l of this.labels) {
      if (!inX(l.x - 50, l.x + l.size * 8)) continue;
      ctx.save();
      ctx.font = `900 ${l.size}px system-ui, "Segoe UI", sans-serif`;
      ctx.fillStyle = rgba(shade(pal.deck, 0.5), 0.13);
      ctx.textBaseline = 'middle';
      ctx.fillText(t(l.text), l.x, l.y);
      ctx.restore();
    }
    // hazard stripes
    for (const st of this.stripes) {
      if (!inX(st.x0, st.x1)) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(st.x0, st.y0, st.x1 - st.x0, st.y1 - st.y0); ctx.clip();
      ctx.fillStyle = shade(pal.deck, -0.45);
      ctx.fillRect(st.x0, st.y0, st.x1 - st.x0, st.y1 - st.y0);
      ctx.fillStyle = rgba(pal.accent, 0.7);
      for (let y = st.y0 - 40; y < st.y1 + 40; y += 16) {
        ctx.beginPath();
        ctx.moveTo(st.x0, y); ctx.lineTo(st.x1, y + (st.x1 - st.x0)); ctx.lineTo(st.x1, y + (st.x1 - st.x0) + 8); ctx.lineTo(st.x0, y + 8);
        ctx.fill();
      }
      ctx.restore();
    }
    // grates
    for (const gr of this.grates) {
      if (!inX(gr.x, gr.x + gr.w)) continue;
      ctx.fillStyle = shade(pal.deck, -0.5);
      roundRect(ctx, gr.x, gr.y, gr.w, gr.h, 3); ctx.fill();
      ctx.strokeStyle = rgba(pal.trim, 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = gr.x + 4; x < gr.x + gr.w - 2; x += 4) { ctx.moveTo(x, gr.y + 3); ctx.lineTo(x, gr.y + gr.h - 3); }
      ctx.stroke();
      ctx.strokeStyle = rgba('#000000', 0.5);
      roundRect(ctx, gr.x, gr.y, gr.w, gr.h, 3); ctx.stroke();
    }
    // trenches (conduit beds; the glowing flow is animated)
    for (const tr of this.trenches) {
      if (!inX(tr.x0, tr.x1)) continue;
      const y = tr.y;
      ctx.fillStyle = shade(pal.deck, -0.6);
      roundRect(ctx, tr.x0, y - 7, tr.x1 - tr.x0, 14, 7); ctx.fill();
      ctx.fillStyle = rgba('#000000', 0.5);
      ctx.fillRect(tr.x0 + 5, y - 7, tr.x1 - tr.x0 - 10, 3);
      ctx.fillStyle = rgba('#ffffff', 0.07);
      ctx.fillRect(tr.x0 + 5, y + 6, tr.x1 - tr.x0 - 10, 1);
      ctx.fillStyle = rgba(pal.glow, 0.18);
      ctx.fillRect(tr.x0 + 6, y - 2, tr.x1 - tr.x0 - 12, 4);
      // clamps
      ctx.fillStyle = shade(pal.trim, -0.1);
      for (let x = tr.x0 + 18; x < tr.x1 - 10; x += 48) ctx.fillRect(x, y - 8, 5, 16);
    }
    // pipes
    for (const p of this.pipes) {
      if (!inX(p.x0, p.x1)) continue;
      for (let k = 0; k < p.n; k++) {
        const y = p.y + (p.top ? k * 6 : -k * 6);
        const g = ctx.createLinearGradient(0, y - 2.5, 0, y + 2.5);
        g.addColorStop(0, shade(pal.trim, 0.25));
        g.addColorStop(0.5, pal.trim);
        g.addColorStop(1, shade(pal.trim, -0.55));
        ctx.fillStyle = rgba('#000000', 0.3);
        ctx.fillRect(p.x0 + 2, y + 1.5, p.x1 - p.x0, 3);
        ctx.fillStyle = g;
        ctx.fillRect(p.x0, y - 2.5, p.x1 - p.x0, 5);
        ctx.fillStyle = shade(pal.trim, -0.35);
        for (let x = p.x0 + 12; x < p.x1; x += 36) ctx.fillRect(x, y - 3, 3, 6);
      }
    }
    // low domes (sensor blisters)
    for (const d of this.domes) {
      if (!inX(d.x - d.rad, d.x + d.rad)) continue;
      ctx.fillStyle = rgba('#000000', 0.35);
      ctx.beginPath(); ctx.ellipse(d.x + 4, d.y + 4, d.rad, d.rad * 0.95, 0, 0, Math.PI * 2); ctx.fill();
      const g = ctx.createRadialGradient(d.x - d.rad * 0.35, d.y - d.rad * 0.4, 1, d.x, d.y, d.rad);
      g.addColorStop(0, shade(pal.wallTop, 0.45));
      g.addColorStop(0.6, pal.wall);
      g.addColorStop(1, shade(pal.wall, -0.5));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.rad, 0, Math.PI * 2); ctx.fill();
    }
    // vents (frames; the glow inside pulses)
    for (const v of this.vents) {
      if (!inX(v.x, v.x + v.w)) continue;
      ctx.fillStyle = shade(pal.deck, -0.6);
      roundRect(ctx, v.x - 2, v.y - 2, v.w + 4, v.h + 4, 3); ctx.fill();
      ctx.strokeStyle = shade(pal.trim, 0.1);
      ctx.lineWidth = 1;
      roundRect(ctx, v.x - 2, v.y - 2, v.w + 4, v.h + 4, 3); ctx.stroke();
    }
    // runway
    const rw = this.runway;
    if (inX(rw.x0 - 40, rw.x1 + 40)) {
      ctx.save();
      ctx.fillStyle = shade(pal.deck, -0.42);
      ctx.fillRect(rw.x0, rw.y0, rw.x1 - rw.x0, rw.y1 - rw.y0);
      ctx.strokeStyle = rgba('#ffffff', 0.6);
      ctx.lineWidth = 2;
      ctx.strokeRect(rw.x0 + 3, rw.y0 + 3, rw.x1 - rw.x0 - 6, rw.y1 - rw.y0 - 6);
      // centre line
      ctx.setLineDash([22, 18]);
      ctx.beginPath(); ctx.moveTo(rw.x0 + 70, (rw.y0 + rw.y1) / 2); ctx.lineTo(rw.x1 - 20, (rw.y0 + rw.y1) / 2); ctx.stroke();
      ctx.setLineDash([]);
      // threshold bars
      ctx.fillStyle = rgba('#ffffff', 0.7);
      for (let k = 0; k < 6; k++) ctx.fillRect(rw.x0 + 14, rw.y0 + 12 + k * ((rw.y1 - rw.y0 - 24) / 6), 34, 8);
      // chevrons pointing the landing direction
      ctx.strokeStyle = rgba(pal.accent, 0.8);
      ctx.lineWidth = 4;
      const cy = (rw.y0 + rw.y1) / 2;
      for (let k = 0; k < 3; k++) {
        const x = rw.x0 + 90 + k * 26;
        ctx.beginPath(); ctx.moveTo(x, cy - 26); ctx.lineTo(x + 16, cy); ctx.lineTo(x, cy + 26); ctx.stroke();
      }
      ctx.font = '900 34px system-ui, sans-serif';
      ctx.fillStyle = rgba('#ffffff', 0.55);
      ctx.textBaseline = 'middle';
      ctx.save();
      ctx.translate(rw.x1 - 60, cy);
      ctx.rotate(Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.fillText('RAD', 0, 0);
      ctx.restore();
      ctx.restore();
    }
  }

  wallHeight(wl) { return 10 + wl.h * 6; }

  drawWallShadow(ctx, wl) {
    const hgt = this.wallHeight(wl);
    const dx = hgt * 0.9, dy = hgt * 1.0;
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.beginPath();
    ctx.moveTo(wl.x1, wl.y0);
    ctx.lineTo(wl.x1 + dx, wl.y0 + dy);
    ctx.lineTo(wl.x1 + dx, wl.y1 + dy);
    ctx.lineTo(wl.x0 + dx, wl.y1 + dy);
    ctx.lineTo(wl.x0, wl.y1);
    ctx.lineTo(wl.x1, wl.y1);
    ctx.closePath();
    ctx.fill();
    // soft penumbra
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    ctx.fillRect(wl.x0 + 4, wl.y1, wl.x1 - wl.x0 + dx + 4, dy + 6);
  }

  drawWall(ctx, wl) {
    const pal = this.pal;
    const hgt = this.wallHeight(wl);
    const ox = -hgt * 0.35, oy = -hgt * 0.75;
    const { x0, y0, x1, y1 } = wl;
    // south face
    let g = ctx.createLinearGradient(0, y1 + oy, 0, y1);
    g.addColorStop(0, shade(pal.wall, 0.05));
    g.addColorStop(1, shade(pal.wall, -0.35));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x0 + ox, y1 + oy); ctx.lineTo(x1 + ox, y1 + oy); ctx.lineTo(x1, y1); ctx.lineTo(x0, y1);
    ctx.closePath(); ctx.fill();
    // east face
    ctx.fillStyle = shade(pal.wall, -0.45);
    ctx.beginPath();
    ctx.moveTo(x1 + ox, y0 + oy); ctx.lineTo(x1, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 + ox, y1 + oy);
    ctx.closePath(); ctx.fill();
    // stripes on the south face
    if (wl.h >= 2 && x1 - x0 >= T) {
      ctx.fillStyle = rgba(pal.glow, 0.5);
      for (let x = x0 + 6; x < x1 - 6; x += 12) ctx.fillRect(x + ox * 0.5, y1 + oy * 0.5 - 1, 5, 2);
    }
    // top face
    const tx0 = x0 + ox, ty0 = y0 + oy, tw = x1 - x0, th = y1 - y0;
    g = ctx.createLinearGradient(tx0, ty0, tx0 + tw, ty0 + th);
    g.addColorStop(0, shade(pal.wallTop, 0.22));
    g.addColorStop(1, shade(pal.wallTop, -0.12));
    ctx.fillStyle = g;
    ctx.fillRect(tx0, ty0, tw, th);
    // top details
    ctx.strokeStyle = rgba('#000000', 0.25);
    ctx.lineWidth = 1;
    if (tw >= 2 * T && th >= 2 * T) {
      ctx.strokeRect(tx0 + 6, ty0 + 6, tw - 12, th - 12);
      ctx.fillStyle = rgba('#000000', 0.18);
      ctx.fillRect(tx0 + 10, ty0 + 10, tw - 20, th - 20);
      ctx.fillStyle = rgba(pal.glow, 0.25);
      ctx.fillRect(tx0 + 10, ty0 + 10, tw - 20, 2);
    } else {
      ctx.beginPath();
      if (th > tw) for (let y = ty0 + T; y < ty0 + th; y += T) { ctx.moveTo(tx0 + 2, y); ctx.lineTo(tx0 + tw - 2, y); }
      else for (let x = tx0 + T; x < tx0 + tw; x += T) { ctx.moveTo(x, ty0 + 2); ctx.lineTo(x, ty0 + th - 2); }
      ctx.stroke();
    }
    // edge highlight and emissive trim
    ctx.strokeStyle = rgba('#ffffff', 0.35);
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(tx0, ty0 + th); ctx.lineTo(tx0, ty0); ctx.lineTo(tx0 + tw, ty0); ctx.stroke();
    ctx.strokeStyle = rgba(pal.glow, 0.85);
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(tx0, ty0 + th); ctx.lineTo(tx0 + tw, ty0 + th); ctx.lineTo(tx0 + tw, ty0); ctx.stroke();
  }

  // ---------------------------------------------------------------- animated

  drawDynamic(ctx, vx0, vx1, time, landNow, glowSprite) {
    const pal = this.pal;
    const inX = (a, b) => b >= vx0 - 40 && a <= vx1 + 40;
    ctx.save();
    // scorch marks
    for (const s of this.scorch) {
      if (!inX(s.x - s.r, s.x + s.r)) continue;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
      g.addColorStop(0, 'rgba(0,0,0,0.55)');
      g.addColorStop(0.6, 'rgba(10,6,4,0.3)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'lighter';
    // conduit flow
    for (const tr of this.trenches) {
      if (!inX(tr.x0, tr.x1)) continue;
      ctx.strokeStyle = rgba(pal.glow, 0.16);
      ctx.lineWidth = 9;
      ctx.beginPath(); ctx.moveTo(tr.x0 + 8, tr.y); ctx.lineTo(tr.x1 - 8, tr.y); ctx.stroke();
      ctx.strokeStyle = rgba(pal.glow, 0.85);
      ctx.lineWidth = 2.5;
      ctx.setLineDash([14, 26]);
      ctx.lineDashOffset = -time * 140 - tr.x0;
      ctx.beginPath(); ctx.moveTo(tr.x0 + 8, tr.y); ctx.lineTo(tr.x1 - 8, tr.y); ctx.stroke();
      ctx.setLineDash([]);
    }
    // vents
    for (const v of this.vents) {
      if (!inX(v.x, v.x + v.w)) continue;
      const a = 0.25 + 0.2 * Math.sin(time * 2.2 + v.ph);
      ctx.fillStyle = rgba(pal.glow, a);
      ctx.fillRect(v.x, v.y, v.w, v.h);
      ctx.fillStyle = rgba(pal.glow, a * 0.5);
      for (let x = v.x + 3; x < v.x + v.w; x += 5) ctx.fillRect(x, v.y, 1.5, v.h);
    }
    // blinking edge lights
    for (const l of this.lights) {
      if (!inX(l.x, l.x)) continue;
      const on = ((time * 0.8 + l.ph) % 1) < 0.18;
      const c = l.col === 'glow' ? pal.glow : pal.accent;
      if (on) ctx.drawImage(glowSprite(c), l.x - 10, l.y - 10, 20, 20);
      ctx.fillStyle = on ? '#ffffff' : rgba(c, 0.45);
      ctx.fillRect(l.x - 1.5, l.y - 1.5, 3, 3);
    }
    // runway lights
    const rw = this.runway;
    if (inX(rw.x0, rw.x1)) {
      const n = 16;
      for (let k = 0; k < n; k++) {
        const x = rw.x0 + 10 + k * ((rw.x1 - rw.x0 - 20) / (n - 1));
        const phase = ((time * (landNow ? 2.2 : 0.6)) - k / n) % 1;
        const lit = landNow ? (phase < 0.25 ? 1 : 0.25) : 0.35;
        const c = landNow ? pal.glow : pal.accent;
        for (const y of [rw.y0 - 6, rw.y1 + 6]) {
          if (lit > 0.5) ctx.drawImage(glowSprite(c), x - 14, y - 14, 28, 28);
          ctx.fillStyle = rgba(c, lit);
          ctx.fillRect(x - 2, y - 2, 4, 4);
        }
      }
      if (landNow) {
        const a = 0.12 + 0.1 * Math.sin(time * 6);
        ctx.fillStyle = rgba(pal.glow, a);
        ctx.fillRect(rw.x0, rw.y0, rw.x1 - rw.x0, rw.y1 - rw.y0);
      }
    }
    // engines at the stern
    if (inX(this.L - 60, this.L + 400)) {
      const [rt, rb] = this.rowsAt(this.cols - 1);
      const y0 = HULL_Y0 + rt * T, y1 = HULL_Y0 + rb * T;
      const n = 4;
      for (let k = 0; k < n; k++) {
        const cy = y0 + (k + 0.5) * (y1 - y0) / n;
        const flick = 0.85 + 0.15 * Math.sin(time * 37 + k * 2.1) + 0.08 * Math.sin(time * 91 + k);
        const len = 220 * flick;
        const g = ctx.createLinearGradient(this.L, 0, this.L + len, 0);
        g.addColorStop(0, rgba('#ffffff', 0.9));
        g.addColorStop(0.15, rgba(pal.glow, 0.7));
        g.addColorStop(1, rgba(pal.glow, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(this.L, cy - 22);
        ctx.quadraticCurveTo(this.L + len * 0.4, cy - 16, this.L + len, cy);
        ctx.quadraticCurveTo(this.L + len * 0.4, cy + 16, this.L, cy + 22);
        ctx.fill();
        ctx.drawImage(glowSprite(pal.glow), this.L - 40, cy - 50, 100, 100);
      }
    }
    ctx.restore();
  }

  // nozzle housings behind the stern (drawn under the flames)
  drawStern(ctx) {
    const pal = this.pal;
    const [rt, rb] = this.rowsAt(this.cols - 1);
    const y0 = HULL_Y0 + rt * T, y1 = HULL_Y0 + rb * T;
    const n = 4;
    for (let k = 0; k < n; k++) {
      const cy = y0 + (k + 0.5) * (y1 - y0) / n;
      const g = ctx.createLinearGradient(0, cy - 26, 0, cy + 26);
      g.addColorStop(0, shade(pal.wallTop, 0.2));
      g.addColorStop(0.5, pal.wall);
      g.addColorStop(1, shade(pal.wall, -0.6));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(this.L - 4, cy - 30);
      ctx.lineTo(this.L + 22, cy - 24);
      ctx.lineTo(this.L + 22, cy + 24);
      ctx.lineTo(this.L - 4, cy + 30);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgba(pal.glow, 0.6);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // small silhouette for the radar strip
  thumbnail(w, h) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const sx = w / this.L, sy = h / (HULL_Y1 - HULL_Y0);
    ctx.setTransform(sx, 0, 0, sy, 0, -HULL_Y0 * sy);
    this.tracePath(ctx, 0, this.cols);
    ctx.fillStyle = rgba(this.pal.trim, 0.55);
    ctx.fill();
    ctx.fillStyle = rgba(this.pal.wallTop, 0.95);
    for (const wl of this.walls) ctx.fillRect(wl.x0, wl.y0, wl.x1 - wl.x0 + 8 / sx, wl.y1 - wl.y0);
    const rw = this.runway;
    ctx.fillStyle = rgba(this.pal.accent, 0.8);
    ctx.fillRect(rw.x0, rw.y0, rw.x1 - rw.x0, rw.y1 - rw.y0);
    return cv;
  }
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && q[0] === p[0] && q[1] === p[1]) continue;
    // collapse collinear horizontal runs
    if (out.length >= 2) {
      const a = out[out.length - 2];
      if (a[1] === q[1] && q[1] === p[1]) { out[out.length - 1] = p; continue; }
      if (a[0] === q[0] && q[0] === p[0]) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

// cut every inner corner of a polyline by k units (octagonal look)
function chamfer(pts, k) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], [cx, cy] = pts[i + 1];
    const l1 = Math.hypot(bx - ax, by - ay), l2 = Math.hypot(cx - bx, cy - by);
    const kk = Math.min(k, l1 / 2, l2 / 2);
    out.push([bx - (bx - ax) / l1 * kk, by - (by - ay) / l1 * kk]);
    out.push([bx + (cx - bx) / l2 * kk, by + (cy - by) / l2 * kk]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export { CY0, CY1 };
