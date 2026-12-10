// Pre-rendered sprites. Everything is drawn with vector paths and
// gradients once, at high resolution, into offscreen canvases; at run time
// they are only blitted, rotated and scaled.

import { shade, rgba } from '../engine/color.js';

const SS = 4; // sprite pixels per world unit (crisp up to 4K)

function make(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(w * SS);
  cv.height = Math.ceil(h * SS);
  const ctx = cv.getContext('2d');
  ctx.setTransform(SS, 0, 0, SS, (w / 2) * SS, (h / 2) * SS);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw(ctx);
  return { canvas: cv, w, h };
}

export function blit(ctx, spr, x, y, rot = 0, sx = 1, sy = 1, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  if (alpha !== 1) ctx.globalAlpha *= alpha;
  ctx.drawImage(spr.canvas, -spr.w / 2, -spr.h / 2, spr.w, spr.h);
  ctx.restore();
}

// ---- glow sprites (radial gradients), cached per colour -------------------

const glows = new Map();
export function glowSprite(color) {
  let g = glows.get(color);
  if (g) return g;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, rgba('#ffffff', 0.9));
  gr.addColorStop(0.12, rgba(color, 0.85));
  gr.addColorStop(0.4, rgba(color, 0.25));
  gr.addColorStop(1, rgba(color, 0));
  c.fillStyle = gr;
  c.fillRect(0, 0, 64, 64);
  glows.set(color, cv);
  return cv;
}

const softs = new Map();
export function softSprite(color) {
  let g = softs.get(color);
  if (g) return g;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, rgba(color, 0.7));
  gr.addColorStop(0.5, rgba(color, 0.25));
  gr.addColorStop(1, rgba(color, 0));
  c.fillStyle = gr;
  c.fillRect(0, 0, 64, 64);
  softs.set(color, cv);
  return cv;
}

// ---- player ship -------------------------------------------------------

function shipPath(ctx) {
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.bezierCurveTo(22, -3, 12, -5, 2, -7);
  ctx.lineTo(-10, -19);
  ctx.lineTo(-17, -19);
  ctx.lineTo(-13, -8);
  ctx.lineTo(-24, -6);
  ctx.lineTo(-24, 6);
  ctx.lineTo(-13, 8);
  ctx.lineTo(-17, 19);
  ctx.lineTo(-10, 19);
  ctx.lineTo(2, 7);
  ctx.bezierCurveTo(12, 5, 22, 3, 30, 0);
  ctx.closePath();
}

export function makeShip(colors, under = false) {
  const hull = under ? shade(colors.ship, -0.45) : colors.ship;
  const accent = colors.shipAccent;
  return make(64, 44, (ctx) => {
    // body
    shipPath(ctx);
    const g = ctx.createLinearGradient(0, -19, 0, 19);
    g.addColorStop(0, shade(hull, 0.3));
    g.addColorStop(0.45, hull);
    g.addColorStop(0.55, shade(hull, -0.2));
    g.addColorStop(1, shade(hull, -0.55));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = shade(hull, -0.6);
    ctx.stroke();
    // wing panels
    ctx.fillStyle = rgba('#000000', 0.18);
    ctx.beginPath(); ctx.moveTo(-2, -7); ctx.lineTo(-11, -17); ctx.lineTo(-14, -17); ctx.lineTo(-10, -8); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-2, 7); ctx.lineTo(-11, 17); ctx.lineTo(-14, 17); ctx.lineTo(-10, 8); ctx.closePath(); ctx.fill();
    // accent stripes
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-4, -9); ctx.lineTo(-12, -17.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-4, 9); ctx.lineTo(-12, 17.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(26, 0.2); ctx.lineTo(10, 0.2); ctx.stroke();
    if (!under) {
      // cockpit canopy
      const cg = ctx.createLinearGradient(4, -4, 14, 4);
      cg.addColorStop(0, '#e9fffb');
      cg.addColorStop(0.35, '#5fd8ff');
      cg.addColorStop(1, '#0b2a55');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(16, 0); ctx.bezierCurveTo(12, -4, 4, -4.5, 1, -3); ctx.lineTo(1, 3); ctx.bezierCurveTo(4, 4.5, 12, 4, 16, 0);
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.7);
      ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(13, -1.5); ctx.lineTo(5, -2.6); ctx.stroke();
    } else {
      ctx.fillStyle = rgba(accent, 0.5);
      ctx.fillRect(-6, -2, 18, 4);
    }
    // engine housings
    ctx.fillStyle = shade(hull, -0.5);
    ctx.fillRect(-26, -5.5, 5, 4);
    ctx.fillRect(-26, 1.5, 5, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-27, -4.8, 1.5, 2.6);
    ctx.fillRect(-27, 2.2, 1.5, 2.6);
    // wingtip lights
    ctx.fillStyle = '#ff4060';
    ctx.beginPath(); ctx.arc(-15, -18.5, 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#40ff80';
    ctx.beginPath(); ctx.arc(-15, 18.5, 1.3, 0, Math.PI * 2); ctx.fill();
  });
}

// silhouette used for the shadow on the deck
export function makeShipShadow() {
  return make(64, 44, (ctx) => {
    shipPath(ctx);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fill();
  });
}

// ---- enemies -------------------------------------------------------------

export function makeEnemies(pal) {
  const glow = pal.glow, acc = pal.accent;
  const red = '#ff3d5a';
  const out = {};
  // Dart: arrow-head interceptor (points +x)
  out.dart = make(40, 32, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(16, 0); ctx.lineTo(-10, -13); ctx.lineTo(-5, 0); ctx.lineTo(-10, 13); ctx.closePath();
    const g = ctx.createLinearGradient(0, -13, 0, 13);
    g.addColorStop(0, '#ff9db0'); g.addColorStop(0.5, red); g.addColorStop(1, '#5a0d1e');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#ffd0da'; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath(); ctx.arc(4, 0, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = rgba('#ffffff', 0.8);
    ctx.fillRect(-9, -1, 4, 2);
  });
  // Saucer: spinning disc with lights
  out.saucer = make(40, 40, (ctx) => {
    const g = ctx.createRadialGradient(-5, -5, 2, 0, 0, 16);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#b9c4d6'); g.addColorStop(1, '#3a4252');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#1d222c'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = acc;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      ctx.beginPath(); ctx.arc(Math.cos(a) * 11, Math.sin(a) * 11, 1.6, 0, Math.PI * 2); ctx.fill();
    }
    const d = ctx.createRadialGradient(-2, -2, 0, 0, 0, 6);
    d.addColorStop(0, '#ffffff'); d.addColorStop(0.5, '#ff5a7a'); d.addColorStop(1, '#5a0d1e');
    ctx.fillStyle = d;
    ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill();
  });
  // Scythe: three curved blades, spins fast
  out.scythe = make(44, 44, (ctx) => {
    for (let k = 0; k < 3; k++) {
      ctx.save();
      ctx.rotate(k * Math.PI * 2 / 3);
      ctx.beginPath();
      ctx.moveTo(0, -4);
      ctx.quadraticCurveTo(14, -10, 19, 2);
      ctx.quadraticCurveTo(11, -3, 3, 3);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, -8, 18, 4);
      g.addColorStop(0, '#ffd77a'); g.addColorStop(1, '#a2460a');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = '#fff0c0'; ctx.lineWidth = 0.6; ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#2a1a0a';
    ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff9d3d';
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
  });
  // Warden: heavy gunship (points +x)
  out.warden = make(60, 52, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(24, 0); ctx.lineTo(10, -10); ctx.lineTo(4, -22); ctx.lineTo(-14, -22); ctx.lineTo(-20, -10);
    ctx.lineTo(-26, -8); ctx.lineTo(-26, 8); ctx.lineTo(-20, 10); ctx.lineTo(-14, 22); ctx.lineTo(4, 22); ctx.lineTo(10, 10);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -22, 0, 22);
    g.addColorStop(0, '#c99aff'); g.addColorStop(0.5, '#6a3dbd'); g.addColorStop(1, '#1e0d3d');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#e8d6ff'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#1e0d3d';
    ctx.fillRect(-10, -18, 12, 6); ctx.fillRect(-10, 12, 12, 6);
    ctx.fillStyle = '#ff3d8a';
    ctx.beginPath(); ctx.arc(6, 0, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(7, -1, 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = glow;
    ctx.fillRect(-28, -5, 3, 3); ctx.fillRect(-28, 2, 3, 3);
  });
  // homing mine
  out.mine = make(28, 28, (ctx) => {
    ctx.fillStyle = '#4a1010';
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      ctx.save(); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(8, -2); ctx.lineTo(12.5, 0); ctx.lineTo(8, 2); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, 9);
    g.addColorStop(0, '#ffb0b0'); g.addColorStop(0.5, '#d01c2c'); g.addColorStop(1, '#3a0508');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 9, 0, Math.PI * 2); ctx.fill();
  });
  return out;
}

// ---- ground installations (drawn top-down, sitting on the deck) ----------

export function makeGround(pal) {
  const out = {};
  const metal = (ctx, r, c1, c2) => {
    const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, 1, 0, 0, r);
    g.addColorStop(0, shade(c1, 0.4)); g.addColorStop(0.6, c1); g.addColorStop(1, c2);
    return g;
  };
  const pad = (ctx, s = 22) => {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-s + 3, -s + 3, s * 2, s * 2);
    ctx.fillStyle = shade(pal.deck, -0.3);
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.strokeStyle = rgba(pal.accent, 0.6);
    ctx.lineWidth = 1;
    ctx.strokeRect(-s + 2, -s + 2, s * 2 - 4, s * 2 - 4);
    ctx.fillStyle = rgba(pal.accent, 0.8);
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect(x * (s - 5) - 2, y * (s - 5) - 2, 4, 4);
  };
  out.tank = make(52, 52, (ctx) => {
    pad(ctx);
    for (const [x, y] of [[-8, -8], [8, 8], [8, -8], [-8, 8]]) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.arc(x + 2, y + 2, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = metal(ctx, 8, '#c8d2de', '#46505e');
      ctx.save(); ctx.translate(x, y);
      ctx.fillStyle = metal(ctx, 8, '#c8d2de', '#46505e');
      ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = rgba(pal.accent, 0.9); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
  });
  out.silo = make(52, 52, (ctx) => {
    pad(ctx);
    ctx.fillStyle = '#141a22';
    ctx.beginPath(); ctx.arc(0, 0, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = metal(ctx, 13, '#9aa7b8', '#2c333e');
    ctx.beginPath(); ctx.arc(0, 0, 13, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#1b2029'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-13, 0); ctx.lineTo(13, 0); ctx.moveTo(0, -13); ctx.lineTo(0, 13); ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
  });
  out.gen = make(52, 52, (ctx) => {
    pad(ctx);
    ctx.fillStyle = metal(ctx, 16, '#7d8899', '#262c36');
    ctx.fillRect(-16, -12, 32, 24);
    ctx.strokeStyle = '#11151b'; ctx.lineWidth = 1; ctx.strokeRect(-16, -12, 32, 24);
    for (let k = -2; k <= 2; k++) {
      ctx.fillStyle = shade(pal.glow, -0.2);
      ctx.fillRect(k * 6 - 2, -10, 4, 20);
      ctx.fillStyle = rgba('#ffffff', 0.5);
      ctx.fillRect(k * 6 - 2, -10, 1, 20);
    }
  });
  out.dishBase = make(52, 52, (ctx) => {
    pad(ctx);
    ctx.fillStyle = metal(ctx, 7, '#a0abbb', '#2c333e');
    ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
  });
  out.dish = make(40, 40, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(3, 3, 16, 9, 0, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createLinearGradient(0, -9, 0, 9);
    g.addColorStop(0, '#f2f6fb'); g.addColorStop(1, '#5b6676');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, 16, 9, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#2c333e'; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(14, 0); ctx.stroke();
    ctx.fillStyle = pal.accent;
    ctx.beginPath(); ctx.arc(14, 0, 2, 0, Math.PI * 2); ctx.fill();
  });
  out.turretBase = make(52, 52, (ctx) => {
    pad(ctx);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath(); ctx.arc(2, 2, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = metal(ctx, 14, '#8592a5', '#1f252e');
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ff3d5a'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.stroke();
  });
  out.turretGun = make(44, 24, (ctx) => {
    ctx.fillStyle = '#1b2029';
    ctx.fillRect(2, -5, 18, 3); ctx.fillRect(2, 2, 18, 3);
    ctx.fillStyle = '#b7c2d2';
    ctx.fillRect(2, -4.5, 17, 1.5); ctx.fillRect(2, 2.5, 17, 1.5);
    const g = ctx.createRadialGradient(-2, -2, 1, 0, 0, 8);
    g.addColorStop(0, '#dfe6f0'); g.addColorStop(1, '#3b4452');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff3d5a';
    ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI * 2); ctx.fill();
  });
  out.mineport = make(52, 52, (ctx) => {
    pad(ctx);
    ctx.fillStyle = '#0d0f14';
    ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
    for (let k = 0; k < 6; k++) {
      ctx.save(); ctx.rotate(k * Math.PI / 3);
      ctx.fillStyle = k % 2 ? '#ffcc33' : '#20242c';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 14, 0, Math.PI / 3); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#0d0f14';
    ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill();
  });
  out.coreBase = make(60, 60, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI / 8; ctx.lineTo(Math.cos(a) * 27 + 3, Math.sin(a) * 27 + 3); }
    ctx.fill();
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4 + Math.PI / 8; ctx.lineTo(Math.cos(a) * 26, Math.sin(a) * 26); }
    ctx.closePath();
    ctx.fillStyle = shade(pal.wall, -0.2); ctx.fill();
    ctx.strokeStyle = pal.glow; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = '#05080a';
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgba(pal.glow, 0.5); ctx.lineWidth = 1;
    for (let k = 0; k < 4; k++) {
      ctx.save(); ctx.rotate(k * Math.PI / 2);
      ctx.fillStyle = shade(pal.trim, -0.1);
      ctx.fillRect(17, -3, 8, 6);
      ctx.restore();
    }
  });
  out.wreck = make(52, 52, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,30,0.8)'; ctx.lineWidth = 2;
    for (let k = 0; k < 7; k++) {
      const a = k * 0.9 + 0.3;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * 5, Math.sin(a) * 5); ctx.lineTo(Math.cos(a) * 17, Math.sin(a) * 15); ctx.stroke();
    }
  });
  return out;
}
