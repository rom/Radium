// Heads-up display, drawn on the game canvas in screen space.

import { rgba, shade } from '../engine/color.js';
import { roundRect } from './hull.js';
import { t } from '../i18n.js';
import { clamp, TAU } from '../config.js';

const FONT = '"Avenir Next", "Segoe UI", Roboto, "Helvetica Neue", system-ui, sans-serif';

function panel(ctx, x, y, w, h, color, r = 10) {
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(18,24,40,0.62)');
  g.addColorStop(1, 'rgba(6,9,18,0.5)');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = rgba(color, 0.35);
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + r, y + 0.5); ctx.lineTo(x + w - r, y + 0.5);
  ctx.strokeStyle = rgba('#ffffff', 0.18);
  ctx.stroke();
  ctx.restore();
}

function text(ctx, str, x, y, size, color, weight = 800, align = 'left', spacing = 0) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
}

function glowText(ctx, str, x, y, size, color, align = 'center', spacing = 2) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.6;
  text(ctx, str, x, y, size, color, 900, align, spacing);
  ctx.shadowBlur = 0;
  text(ctx, str, x, y, size, shade(color, 0.6), 900, align, spacing);
  ctx.restore();
}

function miniShip(ctx, x, y, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(10, 0); ctx.lineTo(-4, -7); ctx.lineTo(-2, 0); ctx.lineTo(-4, 7);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

export function drawHUD(ctx, game, view, extra) {
  const { scale, W, H } = view;
  const s = game.settings, hud = s.colors.hud, pal = game.def.palette;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  const pad = 12;

  // vignette
  if (!view.vignette || view.vignette.w !== W || view.vignette.h !== H) {
    const v = document.createElement('canvas');
    v.width = 256; v.height = 256;
    const c = v.getContext('2d');
    const g = c.createRadialGradient(128, 128, 70, 128, 128, 182);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = g; c.fillRect(0, 0, 256, 256);
    view.vignette = { canvas: v, w: W, h: H };
  }
  ctx.drawImage(view.vignette.canvas, 0, 0, W, H);

  if (game.demo) return;

  // score
  panel(ctx, pad, pad, 210, 58, hud);
  text(ctx, t('SCORE'), pad + 14, pad + 18, 11, rgba(hud, 0.7), 700, 'left', 2);
  text(ctx, String(game.score).padStart(8, '0'), pad + 14, pad + 46, 28, '#ffffff', 800, 'left', 1);
  const hi = Math.max(game.hiScore, game.score);
  text(ctx, t('HI') + ' ' + String(hi).padStart(8, '0'), pad + 196, pad + 18, 11, rgba(hud, 0.7), 700, 'right', 1);

  // lives & difficulty, below the language flags when they show
  const lw = 160, ly = pad + (view.flags || 0);
  panel(ctx, W - pad - lw, ly, lw, 58, hud);
  text(ctx, t(game.diff.label).toUpperCase(), W - pad - 14, ly + 18, 11, rgba(hud, 0.7), 700, 'right', 2);
  const n = Math.min(game.lives, 7);
  for (let i = 0; i < n; i++) miniShip(ctx, W - pad - 24 - i * 19, ly + 38, 1.15, i === 0 && game.phase === 'dead' ? rgba(hud, 0.3) : s.colors.shipAccent);
  if (game.lives > 7) text(ctx, '+' + (game.lives - 7), W - pad - lw + 12, ly + 44, 13, '#ffffff', 800);

  // level / cores / timer
  const cw = Math.min(420, W - 2 * (210 + pad + 24));
  if (cw > 200) {
    const cx = W / 2, x = cx - cw / 2;
    panel(ctx, x, pad, cw, 58, hud);
    text(ctx, `${String(game.def.number).padStart(2, '0')} · ${t(game.def.name)}`, x + 14, pad + 20, 13, '#ffffff', 800, 'left', 2);
    // cores
    const cn = game.coresTotal;
    for (let i = 0; i < cn; i++) {
      const alive = i < game.coresLeft;
      const px = x + cw - 16 - i * 15, py = pad + 15;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; ctx.lineTo(px + Math.cos(a) * 5.5, py + Math.sin(a) * 5.5); }
      ctx.closePath();
      ctx.fillStyle = alive ? pal.glow : 'rgba(255,255,255,0.12)';
      ctx.fill();
    }
    // timer / land now
    const by = pad + 34, bw = cw - 28;
    if (game.landNow) {
      const on = Math.floor(game.time * 3) % 2 === 0;
      text(ctx, on ? `▶  ${t('LAND NOW')}  ◀` : t('LAND NOW'), x + cw / 2, by + 15, 17, on ? pal.glow : '#ffffff', 900, 'center', 4);
    } else {
      const f = game.timeFrac();
      roundRect(ctx, x + 14, by, bw, 8, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
      roundRect(ctx, x + 14, by, Math.max(8, bw * f), 8, 4);
      ctx.fillStyle = f < 0.15 ? '#ff4d6a' : hud; ctx.fill();
      text(ctx, `${Math.ceil(game.timeLeft)}s`, x + 14, by + 22, 10, rgba(hud, 0.75), 700, 'left', 1);
      text(ctx, t('DESTROY THE CORES · THEN LAND'), x + cw - 14, by + 22, 10, rgba(hud, 0.6), 700, 'right', 1);
    }
  }

  // radar strip
  const rw = Math.min(W - 2 * pad - 20, 760), rh = 26;
  const rx = (W - rw) / 2, ry = H - rh - pad - 6;
  panel(ctx, rx - 8, ry - 6, rw + 16, rh + 12, hud, 8);
  const th = game.radarThumb(Math.round(rw * scale), Math.round(rh * scale));
  ctx.globalAlpha = 0.9;
  ctx.drawImage(th, rx, ry, rw, rh);
  ctx.globalAlpha = 1;
  const L = game.hull.L;
  const mx = (x) => rx + clamp(x / L, -0.02, 1.02) * rw;
  const my = (y) => ry + clamp((y - 96) / 408, 0, 1) * rh;
  // view window
  ctx.strokeStyle = rgba(hud, 0.6);
  ctx.lineWidth = 1;
  ctx.strokeRect(mx(game.cam.x), ry - 2, Math.max(4, (W / L) * rw), rh + 4);
  for (const g of game.ground) {
    if (!g.alive) continue;
    if (g.type === 'core') {
      ctx.fillStyle = pal.glow;
      ctx.fillRect(mx(g.x) - 2, my(g.y) - 2, 4, 4);
    } else if (g.type === 'turret' || g.type === 'mineport') {
      ctx.fillStyle = 'rgba(255,77,106,0.8)';
      ctx.fillRect(mx(g.x) - 1, my(g.y) - 1, 2, 2);
    }
  }
  if (game.landNow) {
    const r = game.hull.runway;
    const a = 0.5 + 0.5 * Math.sin(game.time * 8);
    ctx.strokeStyle = rgba(pal.glow, a);
    ctx.lineWidth = 2;
    ctx.strokeRect(mx(r.x0) - 2, my(r.y0) - 2, mx(r.x1) - mx(r.x0) + 4, my(r.y1) - my(r.y0) + 4);
  }
  ctx.fillStyle = '#ff4d6a';
  for (const e of game.fighters) if (e.active) ctx.fillRect(mx(e.x) - 1, my(e.y) - 1, 2.5, 2.5);
  const p = game.player;
  ctx.save();
  ctx.translate(mx(p.x), my(p.y));
  ctx.scale(p.facing, 1);
  ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -4); ctx.lineTo(-4, 4); ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // banner (level start)
  const b = game.banner;
  if (b) {
    const f = b.t / b.dur;
    const a = f < 0.15 ? f / 0.15 : f > 0.8 ? (1 - f) / 0.2 : 1;
    ctx.globalAlpha = clamp(a, 0, 1);
    const y = H * 0.36;
    const lineW = Math.min(W * 0.6, 520) * clamp(f * 4, 0, 1);
    ctx.fillStyle = rgba(pal.glow, 0.6);
    ctx.fillRect(W / 2 - lineW / 2, y + 14, lineW, 1.5);
    glowText(ctx, b.title(), W / 2, y, 44, pal.glow, 'center', 8);
    text(ctx, b.sub().toUpperCase(), W / 2, y + 42, 16, '#ffffff', 700, 'center', 4);
    ctx.globalAlpha = 1;
  }
  // message
  const m = game.message;
  if (m && !b) {
    const f = m.t / m.dur;
    const a = f < 0.1 ? f / 0.1 : f > 0.75 ? (1 - f) / 0.25 : 1;
    ctx.globalAlpha = clamp(a, 0, 1);
    glowText(ctx, m.text(), W / 2, H * 0.3 - (1 - Math.min(1, f * 6)) * 14, 28, m.color, 'center', 4);
    ctx.globalAlpha = 1;
  }

  if (game.phase === 'bonus') drawBonus(ctx, game, W, H);
  if (game.phase === 'dead' && game.lives <= 0 && game.phaseT > 0.8) {
    glowText(ctx, t('GAME OVER'), W / 2, H * 0.45, 56, '#ff4d6a', 'center', 10);
  }

  // white flash
  if (game.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${clamp(game.flash, 0, 1) * 0.8})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (extra && extra.fps) text(ctx, extra.fps + ' fps', pad, H - 10, 11, rgba(hud, 0.6), 700);
}

function drawBonus(ctx, game, W, H) {
  const B = game.bonus, pal = game.def.palette;
  const n = B.vals.length;
  const cell = Math.min(84, (W - 80) / n), gap = 8;
  const tw = n * cell + (n - 1) * gap;
  const x0 = (W - tw) / 2, y0 = H * 0.42;
  panel(ctx, x0 - 28, y0 - 84, tw + 56, cell + 150, pal.glow, 16);
  glowText(ctx, t('REACTOR OVERLOAD'), W / 2, y0 - 44, 30, pal.glow, 'center', 6);
  text(ctx, B.stopped ? ' ' : t('PRESS FIRE TO SHUT A ROD'), W / 2, y0 - 18, 12, rgba('#ffffff', 0.75), 700, 'center', 3);
  for (let i = 0; i < n; i++) {
    const x = x0 + i * (cell + gap);
    const on = B.stopped ? i === B.cell : i === Math.floor(B.pos);
    roundRect(ctx, x, y0, cell, cell, 10);
    const g = ctx.createLinearGradient(0, y0, 0, y0 + cell);
    if (on) {
      const hot = B.vals[i] > 0;
      g.addColorStop(0, hot ? shade(pal.glow, 0.4) : '#ff6a85');
      g.addColorStop(1, hot ? shade(pal.glow, -0.4) : '#5a0d1e');
    } else {
      g.addColorStop(0, 'rgba(255,255,255,0.12)');
      g.addColorStop(1, 'rgba(255,255,255,0.03)');
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = on ? '#ffffff' : rgba(pal.glow, 0.35);
    ctx.lineWidth = on ? 2 : 1;
    ctx.stroke();
    // rod
    const rx = x + cell / 2;
    ctx.fillStyle = on ? '#ffffff' : rgba(pal.glow, 0.5);
    roundRect(ctx, rx - 5, y0 + 12, 10, cell - 40, 5); ctx.fill();
    if (B.stopped || on) {
      const v = B.vals[i];
      text(ctx, v ? String(Math.round(v * game.diff.scoreMult)) : '✕', rx, y0 + cell - 10, v ? 13 : 16, on ? '#ffffff' : rgba('#ffffff', 0.55), 800, 'center');
    } else {
      text(ctx, '?', rx, y0 + cell - 10, 14, rgba('#ffffff', 0.35), 800, 'center');
    }
  }
  if (B.stopped) {
    const msg = B.award > 0 ? t('BONUS {n}', { n: B.award }) : t('ROD WAS DEAD');
    glowText(ctx, msg, W / 2, y0 + cell + 46, 26, B.award > 0 ? '#ffe14d' : '#ff6a85', 'center', 4);
  }
  // spinning reactor icon
  ctx.save();
  ctx.translate(W / 2, y0 + cell + (B.stopped ? 0 : 40));
  if (!B.stopped) {
    ctx.rotate(game.time * 2);
    ctx.strokeStyle = rgba(pal.glow, 0.6);
    ctx.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(0, 0, 12, k * TAU / 3, k * TAU / 3 + 1.2);
      ctx.stroke();
    }
  }
  ctx.restore();
}
