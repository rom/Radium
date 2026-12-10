// Deep space behind the hull: a gradient, a pre-rendered nebula with a
// planet, and three parallax star layers.

import { RNG } from '../engine/rng.js';
import { rgba, shade } from '../engine/color.js';
import { VIEW_H } from '../config.js';

export class Background {
  constructor(pal, seed) {
    this.pal = pal;
    this.seed = seed;
    const r = new RNG(seed ^ 0x5eed);
    this.layers = [0.06, 0.16, 0.32].map((par, li) => {
      const stars = [];
      const n = [220, 130, 70][li];
      for (let i = 0; i < n; i++) {
        stars.push({
          x: r.next() * 2400, y: r.next() * VIEW_H * 1.4 - VIEW_H * 0.2,
          s: (li + 1) * (0.45 + r.next() * 0.6), a: 0.35 + r.next() * 0.65,
          tw: r.next() * 6, c: r.chance(0.15) ? pal.glow : r.chance(0.2) ? '#ffd9b0' : '#ffffff',
        });
      }
      return { par, stars, wrap: 2400 };
    });
    this.nebula = null;
    this.nebulaKey = '';
    this.r = r;
  }

  buildNebula(w, h, scale) {
    // rendered at reduced resolution: it is soft anyway
    const k = Math.min(1, 0.5 * scale);
    const cv = document.createElement('canvas');
    cv.width = Math.max(64, Math.ceil(w * k));
    cv.height = Math.max(64, Math.ceil(h * k));
    const ctx = cv.getContext('2d');
    ctx.scale(k, k);
    const pal = this.pal, r = new RNG(this.seed * 7 + 1);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, pal.space[0]);
    g.addColorStop(0.5, pal.space[1]);
    g.addColorStop(1, pal.space[0]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 26; i++) {
      const x = r.next() * w, y = r.next() * h, rad = (0.12 + r.next() * 0.35) * Math.max(w, h);
      const c = pal.nebula[i % 2];
      const rg = ctx.createRadialGradient(x, y, 0, x, y, rad);
      rg.addColorStop(0, rgba(c, 0.13 + r.next() * 0.08));
      rg.addColorStop(0.5, rgba(c, 0.05));
      rg.addColorStop(1, rgba(c, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    // dust lanes
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 10; i++) {
      const x = r.next() * w, y = r.next() * h, rad = (0.08 + r.next() * 0.2) * w;
      const rg = ctx.createRadialGradient(x, y, 0, x, y, rad);
      rg.addColorStop(0, 'rgba(0,0,0,0.35)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    if (pal.planet) {
      const px = w * (0.15 + r.next() * 0.7), py = h * (r.chance(0.5) ? 0.08 : 0.92), pr = h * (0.18 + r.next() * 0.12);
      ctx.save();
      const halo = ctx.createRadialGradient(px, py, pr * 0.9, px, py, pr * 1.5);
      halo.addColorStop(0, rgba(pal.planet, 0.35));
      halo.addColorStop(1, rgba(pal.planet, 0));
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(px, py, pr * 1.5, 0, Math.PI * 2); ctx.fill();
      const pg = ctx.createRadialGradient(px - pr * 0.4, py - pr * 0.4, pr * 0.1, px, py, pr);
      pg.addColorStop(0, shade(pal.planet, 0.25));
      pg.addColorStop(0.6, shade(pal.planet, -0.35));
      pg.addColorStop(1, shade(pal.planet, -0.85));
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      // bands
      ctx.clip();
      ctx.globalAlpha = 0.18;
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = i % 2 ? '#000000' : '#ffffff';
        ctx.fillRect(px - pr, py - pr + i * pr * 0.3 + r.next() * 8, pr * 2, pr * 0.09);
      }
      ctx.restore();
    }
    this.nebula = cv;
  }

  // camX: camera position in world units; draws over the whole canvas
  draw(ctx, camX, viewW, viewH, scale, time) {
    const key = `${Math.round(viewW)}x${Math.round(viewH)}@${scale.toFixed(2)}`;
    if (key !== this.nebulaKey) {
      this.buildNebula(viewW * 1.3, viewH, scale);
      this.nebulaKey = key;
    }
    // nebula drifts very slowly with the camera
    const nw = viewW * 1.3;
    const off = ((camX * 0.02) % (nw - viewW) + (nw - viewW)) % (nw - viewW);
    ctx.drawImage(this.nebula, -off, 0, nw, viewH);
    for (const L of this.layers) {
      const o = camX * L.par;
      for (const s of L.stars) {
        let x = (s.x - o) % L.wrap;
        if (x < 0) x += L.wrap;
        if (x > viewW + 4) continue;
        const tw = 0.75 + 0.25 * Math.sin(time * 2 + s.tw);
        ctx.globalAlpha = s.a * tw;
        ctx.fillStyle = s.c;
        ctx.fillRect(x, s.y * viewH / VIEW_H, s.s, s.s);
      }
    }
    ctx.globalAlpha = 1;
  }
}
