// Particle system with a fixed pool. Kinds:
//   spark  - bright streak, additive
//   glow   - soft additive puff (fire, flashes)
//   smoke  - dark puff, normal blending
//   debris - spinning shard
//   ring   - expanding shockwave
//   text   - floating score text

import { glowSprite, softSprite } from './sprites.js';
import { rgba } from '../engine/color.js';

const MAX = 2600;

export class Particles {
  constructor() {
    this.p = [];
    this.density = 1;
  }

  clear() { this.p.length = 0; }

  add(o) {
    if (this.p.length >= MAX) this.p.shift();
    o.t = 0;
    this.p.push(o);
    return o;
  }

  n(k) { return Math.max(1, Math.round(k * this.density)); }

  explosion(x, y, color, size = 1, vx = 0, vy = 0) {
    const R = Math.random;
    this.add({ k: 'ring', x, y, r: 6 * size, r1: 70 * size, life: 0.45, color });
    this.add({ k: 'glow', x, y, vx: vx * 0.3, vy: vy * 0.3, s: 90 * size, s1: 20 * size, life: 0.35, color: '#ffffff' });
    for (let i = 0; i < this.n(10 * size); i++) {
      const a = R() * Math.PI * 2, sp = (40 + R() * 160) * size;
      this.add({ k: 'glow', x, y, vx: Math.cos(a) * sp + vx * 0.3, vy: Math.sin(a) * sp + vy * 0.3, s: (26 + R() * 30) * size, s1: 4, life: 0.4 + R() * 0.5, color: R() < 0.5 ? color : '#ffb347', drag: 2.5 });
    }
    for (let i = 0; i < this.n(18 * size); i++) {
      const a = R() * Math.PI * 2, sp = (200 + R() * 500) * size;
      this.add({ k: 'spark', x, y, vx: Math.cos(a) * sp + vx * 0.3, vy: Math.sin(a) * sp + vy * 0.3, life: 0.25 + R() * 0.45, color: R() < 0.6 ? '#ffffff' : color, drag: 3, w: 1.5 + R() * 1.5 });
    }
    for (let i = 0; i < this.n(6 * size); i++) {
      const a = R() * Math.PI * 2, sp = (60 + R() * 220) * size;
      this.add({ k: 'debris', x, y, vx: Math.cos(a) * sp + vx * 0.4, vy: Math.sin(a) * sp + vy * 0.4, rot: R() * 6, vr: (R() - 0.5) * 20, s: 2 + R() * 4 * size, life: 0.6 + R() * 0.8, color: '#8a94a6', drag: 1.5 });
    }
    for (let i = 0; i < this.n(5 * size); i++) {
      const a = R() * Math.PI * 2, sp = 20 + R() * 60;
      this.add({ k: 'smoke', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, s: (18 + R() * 20) * size, s1: (50 + R() * 40) * size, life: 0.9 + R() * 0.9, drag: 1.2 });
    }
  }

  sparks(x, y, color, n = 6, dirx = 0, diry = 0) {
    const R = Math.random;
    for (let i = 0; i < this.n(n); i++) {
      const a = Math.atan2(diry, dirx) + Math.PI + (R() - 0.5) * 2.2, sp = 120 + R() * 380;
      this.add({ k: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.12 + R() * 0.25, color, drag: 4, w: 1.2 });
    }
    this.add({ k: 'glow', x, y, s: 26, s1: 2, life: 0.12, color });
  }

  trail(x, y, color, vx, vy, s = 10) {
    this.add({ k: 'glow', x, y, vx, vy, s, s1: 1, life: 0.18 + Math.random() * 0.1, color });
  }

  text(x, y, str, color = '#ffffff', size = 16) {
    this.add({ k: 'text', x, y, vy: -40, str, color, size, life: 1.1 });
  }

  update(dt) {
    const p = this.p;
    let j = 0;
    for (let i = 0; i < p.length; i++) {
      const o = p[i];
      o.t += dt;
      if (o.t >= o.life) continue;
      if (o.vx !== undefined) {
        if (o.drag) { const d = Math.exp(-o.drag * dt); o.vx *= d; o.vy *= d; }
        o.x += o.vx * dt;
        o.y += (o.vy || 0) * dt;
      } else if (o.vy) o.y += o.vy * dt;
      if (o.vr) o.rot += o.vr * dt;
      p[j++] = o;
    }
    p.length = j;
  }

  // draws in world coordinates; layer 'under' = smoke & debris, 'over' = additive
  draw(ctx, x0, x1, layer) {
    if (layer === 'under') {
      for (const o of this.p) {
        if (o.x < x0 - 100 || o.x > x1 + 100) continue;
        const f = o.t / o.life;
        if (o.k === 'smoke') {
          const s = o.s + (o.s1 - o.s) * f;
          ctx.globalAlpha = 0.5 * (1 - f);
          ctx.drawImage(softSprite('#1a1c22'), o.x - s / 2, o.y - s / 2, s, s);
        } else if (o.k === 'debris') {
          ctx.globalAlpha = 1 - f * f;
          ctx.save();
          ctx.translate(o.x, o.y);
          ctx.rotate(o.rot);
          ctx.fillStyle = o.color;
          ctx.fillRect(-o.s, -o.s * 0.4, o.s * 2, o.s * 0.8);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      return;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const o of this.p) {
      if (o.x < x0 - 100 || o.x > x1 + 100) continue;
      const f = o.t / o.life;
      switch (o.k) {
        case 'glow': {
          const s = o.s + (o.s1 - o.s) * f;
          ctx.globalAlpha = 1 - f;
          ctx.drawImage(glowSprite(o.color), o.x - s / 2, o.y - s / 2, s, s);
          break;
        }
        case 'spark': {
          ctx.globalAlpha = 1 - f;
          ctx.strokeStyle = o.color;
          ctx.lineWidth = o.w;
          ctx.beginPath();
          ctx.moveTo(o.x, o.y);
          ctx.lineTo(o.x - o.vx * 0.03, o.y - o.vy * 0.03);
          ctx.stroke();
          break;
        }
        case 'ring': {
          const r = o.r + (o.r1 - o.r) * (1 - Math.pow(1 - f, 3));
          ctx.globalAlpha = (1 - f) * 0.8;
          ctx.strokeStyle = o.color;
          ctx.lineWidth = 3 * (1 - f) + 0.5;
          ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.stroke();
          break;
        }
      }
    }
    ctx.restore();
    // floating texts (normal blending, readable)
    for (const o of this.p) {
      if (o.k !== 'text' || o.x < x0 - 100 || o.x > x1 + 100) continue;
      const f = o.t / o.life;
      ctx.globalAlpha = f < 0.7 ? 1 : 1 - (f - 0.7) / 0.3;
      ctx.font = `800 ${o.size}px system-ui, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.strokeText(o.str, o.x, o.y);
      ctx.fillStyle = o.color;
      ctx.fillText(o.str, o.x, o.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }
}

export { rgba };
