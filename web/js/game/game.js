// The game world: one level at a time, keeping score and lives between
// levels. Simulation runs at a fixed step (config.STEP); rendering draws
// the latest state.

import { T, ROWS, HULL_Y0, HULL_Y1, VIEW_H, CHUNK_COLS, PLAYER_Y_MIN, PLAYER_Y_MAX, clamp, lerp, TAU } from '../config.js';
import { t } from '../i18n.js';
import { levelDef } from './levels.js';
import { Hull, CY0, CY1 } from './hull.js';
import { Background } from './background.js';
import { Particles } from './particles.js';
import { makeShip, makeShipShadow, makeEnemies, makeGround, blit, glowSprite } from './sprites.js';
import { rgba } from '../engine/color.js';

// player handling
const ACCEL = 1500;
const MAX_V = 1150;
const BRAKE = 2700;
const DRAG = 0.32;
const FLIP_V = 170;
const FLIP_TIME = 0.55;
const VY_MAX = 400;
const BOLT_V = 2300;
const FIRE_CD = 0.085;

const ENEMY = {
  dart: { hp: 1, r: 13, pts: 120, speed: 1.1, spin: 0 },
  saucer: { hp: 2, r: 15, pts: 200, speed: 0.9, spin: 3 },
  scythe: { hp: 1, r: 16, pts: 180, speed: 1.3, spin: 12 },
  warden: { hp: 4, r: 22, pts: 400, speed: 0.75, spin: 0 },
};

const GROUND = {
  tank: { hp: 2, r: 20, pts: 150 },
  dish: { hp: 2, r: 20, pts: 250 },
  silo: { hp: 3, r: 18, pts: 200 },
  gen: { hp: 3, r: 20, pts: 300 },
  turret: { hp: 3, r: 18, pts: 350 },
  mineport: { hp: 3, r: 18, pts: 300 },
  core: { hp: 6, r: 24, pts: 1500 },
};

const PATTERNS = ['sine', 'swoop', 'loop', 'zigzag', 'chase', 'pincer'];

export class Game {
  constructor(opts) {
    this.settings = opts.settings;
    this.audio = opts.audio;
    this.input = opts.input;
    this.diff = opts.diff;
    this.demo = !!opts.demo;
    this.events = opts.events || {};
    this.extraLives = opts.extraLives || 0;
    this.score = 0;
    this.lives = Math.max(1, this.diff.lives + this.extraLives);
    this.nextLife = 30000 * this.diff.scoreMult;
    this.levelIndex = opts.level || 0;
    this.startLevel = this.levelIndex;
    this.hiScore = opts.hiScore || 0;
    this.particles = new Particles();
    this.time = 0;
    this.viewW = 1280;
    this.totals = { kills: 0, shots: 0, hits: 0, targets: 0, cores: 0, levels: 0 };
    this.applySettings();
    this.loadLevel(this.levelIndex);
  }

  applySettings() {
    const s = this.settings;
    this.particles.density = s.particles * (s.quality === 'low' ? 0.5 : 1);
    this.shipSprite = makeShip(s.colors);
    this.shipUnder = makeShip(s.colors, true);
    this.shipShadow = makeShipShadow();
  }

  // ------------------------------------------------------------------ level

  loadLevel(i) {
    this.levelIndex = i;
    const def = levelDef(i);
    this.def = def;
    this.hull = new Hull(def, this.diff);
    this.bg = new Background(def.palette, def.seed);
    this.enemySpr = makeEnemies(def.palette);
    this.groundSpr = makeGround(def.palette);
    this.particles.clear();
    this.bolts = [];
    this.fighters = [];
    this.waves = [];
    this.mines = [];
    this.shots = [];
    this.ground = this.hull.spawns.map((s) => ({
      ...s, ...GROUND[s.type], maxHp: GROUND[s.type].hp, alive: true, flash: 0,
      angle: Math.random() * TAU, cd: 1 + Math.random() * 3,
    }));
    this.coresTotal = this.ground.filter((g) => g.type === 'core').length;
    this.coresLeft = this.coresTotal;
    this.targetsTotal = this.ground.length;
    this.stats = { kills: 0, shots: 0, hits: 0, targets: 0, cores: 0, waves: 0, wavesCleared: 0, deaths: 0 };
    this.timeLimit = Math.round(def.time * this.diff.timeMult);
    this.timeLeft = this.timeLimit;
    this.landNow = false;
    this.phase = 'play';
    this.phaseT = 0;
    this.waveT = 3.5;
    this.waveId = 0;
    this.banner = {
      title: () => t('DREADNOUGHT {n}', { n: String(def.number).padStart(2, '0') }),
      sub: () => `${t(def.name)} · ${t(def.cls)}${def.loop ? ' · ' + t('TOUR {n}', { n: def.loop + 1 }) : ''}`,
      t: 0, dur: 3.2,
    };
    this.message = null;
    this.flash = 0;
    this.shake = 0;
    this.bonus = null;
    this.summary = null;
    this.player = {
      x: -260, y: (HULL_Y0 + HULL_Y1) / 2, vx: 650, vy: 0, facing: 1,
      flip: 0, flipFrom: 1, bank: 0, cd: 0, alive: true, invuln: 2.5, alt: 0, gun: 0, scale: 1, landed: false,
    };
    this.cam = { x: this.player.x - this.viewW * 0.3 };
    this.thumb = null;
    this.hullGone = false;
    this.boomed = false;
    if (!this.demo && this.audio) this.audio.startMusic(def.music, 0.7);
  }

  nextLevel() {
    this.totals.levels++;
    this.loadLevel(this.levelIndex + 1);
  }

  // ------------------------------------------------------------------ helpers

  addScore(base, x, y, label = true) {
    if (this.demo) return 0;
    const pts = Math.round(base * this.diff.scoreMult / 10) * 10 || 10;
    this.score += pts;
    if (label && x !== undefined) this.particles.text(x, y - 18, '+' + pts, this.settings.colors.hud, 15);
    while (this.score >= this.nextLife) {
      this.nextLife += 30000 * this.diff.scoreMult;
      this.lives++;
      this.say(() => t('EXTRA SHIP'), '#ffe14d');
      this.audio.play('life');
    }
    return pts;
  }

  // text is a function, so that it follows a language change
  say(text, color = '#ffffff', dur = 1.6) { this.message = { text, color, t: 0, dur }; }

  pan(x) { return clamp((x - (this.cam.x + this.viewW / 2)) / (this.viewW / 2), -1, 1); }

  shakeIt(a) { if (this.settings.shake) this.shake = Math.max(this.shake, a); }

  explode(x, y, color, size, sound = 'boom', vx = 0, vy = 0) {
    this.particles.explosion(x, y, color, size, vx, vy);
    if (sound) this.audio.play(sound, this.pan(x));
  }

  // ------------------------------------------------------------------ update

  update(dt) {
    this.time += dt;
    this.phaseT += dt;
    if (this.banner) { this.banner.t += dt; if (this.banner.t > this.banner.dur) this.banner = null; }
    if (this.message) { this.message.t += dt; if (this.message.t > this.message.dur) this.message = null; }
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.shake = Math.max(0, this.shake - dt * 3);

    const ctl = this.demo ? this.autopilot() : this.controls();
    switch (this.phase) {
      case 'play': this.updatePlay(dt, ctl); break;
      case 'dead': this.updateDead(dt, ctl); break;
      case 'landing': this.updateLanding(dt); break;
      case 'bonus': this.updateBonus(dt); break;
      case 'destruct': this.updateDestruct(dt); break;
      default: break;
    }
    this.updateEntities(dt);
    this.particles.update(dt);
    this.updateCamera(dt);
  }

  controls() {
    const i = this.input;
    return {
      x: i.analog.x, y: i.analog.y,
      fire: i.actions.fire || (this.settings.autofire && this.phase === 'play'),
      bank: i.actions.bank,
    };
  }

  // A simple pilot for the attract mode: full speed, steer into the
  // widest nearby gap, fire at will, turn at the ends of the hull.
  autopilot() {
    const p = this.player, h = this.hull;
    let x = p.facing;
    if ((p.facing > 0 && p.x > h.L + 250) || (p.facing < 0 && p.x < -250)) x = -p.facing;
    const look = Math.max(140, Math.abs(p.vx) * 0.45);
    let ty = this.aiY ?? p.y;
    let narrow = false;
    const c0 = Math.floor(p.x / T), c1 = Math.floor((p.x + p.facing * look) / T);
    for (let c = c0; c !== c1 + p.facing; c += p.facing) {
      if (c < 0 || c >= h.cols) continue;
      const runs = h.freeRuns(c);
      if (runs.length === 1 && runs[0][0] === 0 && runs[0][1] === ROWS) continue;
      let best = null, bd = 1e9;
      for (const [a, b] of runs) {
        const y0 = HULL_Y0 + a * T, y1 = HULL_Y0 + b * T;
        const cy = clamp(p.y, y0 + 16, y1 - 16);
        const d = Math.abs(cy - p.y) - (b - a) * 3;
        if (d < bd) { bd = d; best = [y0, y1, b - a]; }
      }
      if (best) {
        ty = clamp(p.y, best[0] + 16, best[1] - 16);
        if (best[2] < 2) { ty = (best[0] + best[1]) / 2; narrow = true; }
      }
      break;
    }
    if (Math.random() < 0.01) this.aiDrift = (Math.random() - 0.5) * 200;
    if (Math.abs(ty - p.y) < 2 && this.aiDrift) ty = clamp(p.y + this.aiDrift * 0.02, PLAYER_Y_MIN, PLAYER_Y_MAX);
    this.aiY = ty;
    return { x, y: clamp((ty - p.y) / 40, -1, 1), fire: this.fighters.length > 0 || Math.sin(this.time * 2) > 0.3, bank: narrow };
  }

  updatePlay(dt, ctl) {
    const p = this.player;
    this.movePlayer(dt, ctl, true);
    // timer and LAND NOW
    if (!this.demo && !this.landNow) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 10 && Math.ceil(this.timeLeft) !== Math.ceil(this.timeLeft + dt)) this.audio.play('warn');
      if (this.timeLeft <= 0 || this.coresLeft === 0) this.triggerLand();
    }
    // landing
    const rw = this.hull.runway;
    if (this.landNow && !p.flip && p.facing === rw.dir && p.x > rw.x0 + 8 && p.x < rw.x1 - 260 &&
        p.y > rw.y0 + 10 && p.y < rw.y1 - 10) {
      this.startLanding();
    }
    this.spawnWaves(dt);
  }

  triggerLand() {
    this.landNow = true;
    this.timeLeft = Math.max(0, this.timeLeft);
    const all = this.coresLeft === 0;
    this.say(() => (all ? t('ALL CORES DOWN — LAND NOW!') : t('LAND NOW!')), this.def.palette.glow, 3);
    this.audio.play('alarm');
    this.audio.setIntensity(1);
  }

  movePlayer(dt, ctl, canFire) {
    const p = this.player, h = this.hull;
    p.invuln = Math.max(0, p.invuln - dt);
    if (p.flip > 0) {
      p.flip += dt / FLIP_TIME;
      p.vx *= Math.exp(-3 * dt);
      p.alt = Math.sin(Math.PI * Math.min(1, p.flip));
      if (p.flip >= 1) {
        p.flip = 0;
        p.alt = 0;
        p.facing = -p.flipFrom;
        p.vx = p.facing * FLIP_V * 1.1;
      }
    } else {
      // outside the world: force a turn
      let ax = ctl.x;
      if ((p.x > h.L + 700 && p.facing > 0) || (p.x < -700 && p.facing < 0)) ax = -p.facing;
      const fwd = ax * p.facing;
      let sp = p.vx * p.facing;
      if (fwd > 0.25) sp = Math.min(MAX_V, sp + ACCEL * fwd * dt);
      else if (fwd < -0.25) {
        sp -= BRAKE * -fwd * dt;
        if (sp <= FLIP_V) {
          sp = Math.max(sp, 0);
          p.flip = 0.0001;
          p.flipFrom = p.facing;
          this.audio.play('flip');
        }
      } else sp *= Math.exp(-DRAG * dt);
      p.vx = p.facing * Math.max(0, sp);
    }
    // vertical
    const tvy = ctl.y * VY_MAX;
    p.vy += (tvy - p.vy) * Math.min(1, dt * 12);
    p.y = clamp(p.y + p.vy * dt, PLAYER_Y_MIN, PLAYER_Y_MAX);
    p.x += p.vx * dt;
    // banking
    const tb = ctl.bank ? (ctl.y < -0.2 ? -1 : 1) : ctl.y * 0.4;
    const prev = Math.abs(p.bank);
    p.bank += (tb - p.bank) * Math.min(1, dt * 9);
    if (prev < 0.75 && Math.abs(p.bank) >= 0.75) this.audio.play('bank');
    // engine trail
    if (Math.abs(p.vx) > 200 && Math.random() < 0.9) {
      const back = p.x - p.facing * 26;
      this.particles.trail(back, p.y + (Math.random() - 0.5) * 6, this.settings.colors.shipAccent, -p.facing * 60, 0, 8 + Math.abs(p.vx) / 90);
    }
    // weapons
    p.cd -= dt;
    if (canFire && ctl.fire && p.cd <= 0 && p.flip === 0) {
      p.cd = FIRE_CD;
      p.gun ^= 1;
      const by = p.y + (p.gun ? -5 : 5) * Math.cos(p.bank * Math.PI / 2);
      this.bolts.push({ x: p.x + p.facing * 28, y: by, vx: p.facing * BOLT_V + p.vx, life: 0.62 });
      this.stats.shots++;
      this.audio.play('laser', this.pan(p.x));
    }
    // walls
    if (!this.demo && p.invuln <= 0 && p.alt < 0.5) {
      const hw = 19 * this.diff.hitScale;
      const hh = (Math.abs(p.bank) > 0.75 ? 4 : 12.5) * this.diff.hitScale;
      if (h.boxHits(p.x - hw, p.y - hh, p.x + hw, p.y + hh)) this.killPlayer();
    }
  }

  killPlayer() {
    const p = this.player;
    if (!p.alive || this.demo) return;
    p.alive = false;
    this.stats.deaths++;
    this.explode(p.x, p.y, this.settings.colors.shipAccent, 2.2, 'die', p.vx * 0.3, 0);
    this.particles.explosion(p.x, p.y, '#ffffff', 1.2);
    this.shakeIt(1);
    if (this.settings.flashes) this.flash = 0.6;
    this.phase = 'dead';
    this.phaseT = 0;
    this.lives--;
  }

  updateDead(dt) {
    const p = this.player;
    p.vx *= Math.exp(-2 * dt);
    p.x += p.vx * dt;
    this.spawnWaves(dt);
    if (this.phaseT > 2.2) {
      if (this.lives <= 0) {
        this.phase = 'over';
        this.audio.play('gameover');
        this.audio.stopMusic();
        if (this.events.onGameOver) this.events.onGameOver(this.result());
        return;
      }
      // respawn at the same place, in the widest free run
      const c = clamp(Math.floor(p.x / T), 0, this.hull.cols - 1);
      let best = [0, ROWS], bl = -1;
      for (let k = c - 2; k <= c + 2; k++) {
        if (k < 0 || k >= this.hull.cols) continue;
        for (const run of this.hull.freeRuns(k)) if (run[1] - run[0] > bl) { bl = run[1] - run[0]; best = run; }
      }
      p.y = clamp(HULL_Y0 + (best[0] + best[1]) / 2 * T, PLAYER_Y_MIN, PLAYER_Y_MAX);
      p.alive = true;
      p.vx = 0; p.vy = 0; p.flip = 0; p.alt = 0; p.bank = 0;
      p.invuln = this.diff.invuln;
      this.mines.length = 0;
      this.shots.length = 0;
      this.phase = 'play';
      this.phaseT = 0;
    }
  }

  // ---- waves ---------------------------------------------------------------

  spawnWaves(dt) {
    const d = this.diff, def = this.def;
    this.waveT -= dt * (this.landNow ? 1.6 : 1);
    const maxWaves = d.id === 'insane' ? 3 : d.id === 'superhard' || d.id === 'hard' ? 2 : this.demo ? 2 : 1 + (def.number > 6 ? 1 : 0);
    const active = this.waves.filter((w) => !w.done).length;
    if (this.waveT > 0 || active >= maxWaves) return;
    this.waveT = def.waveEvery * d.waveInterval * (0.8 + Math.random() * 0.4);
    const type = def.waves[Math.floor(Math.random() * def.waves.length)];
    let count = Math.round((5 + def.number / 3 + def.loop) * d.waveSize);
    if (type === 'warden') count = Math.max(2, Math.round(count / 2));
    count = clamp(count, 2, 10);
    const pattern = PATTERNS[Math.floor(Math.random() * PATTERNS.length)];
    const p = this.player;
    const ahead = pattern === 'chase' ? false : Math.random() < 0.75;
    const side = (ahead ? p.facing : -p.facing) || 1; // +1: enters from the right edge
    const w = { id: ++this.waveId, count, killed: 0, gone: 0, done: false, type };
    this.waves.push(w);
    this.stats.waves++;
    const y0 = PLAYER_Y_MIN + 30 + Math.random() * (PLAYER_Y_MAX - PLAYER_Y_MIN - 60);
    const speed = 330 * d.enemySpeed * ENEMY[type].speed * (1 + def.loop * 0.12);
    for (let k = 0; k < count; k++) {
      const e = ENEMY[type];
      this.fighters.push({
        type, wave: w, pattern, side, k, speed, y0, hp: e.hp + Math.floor(def.loop / 2), r: e.r,
        delay: k * (pattern === 'pincer' ? 0.12 : 0.22), t: 0, sx: side > 0 ? this.viewW + 60 : -60, y: y0, x: 0,
        rot: 0, flash: 0, alive: true, active: false,
        fireCd: (1 + Math.random() * 2.5) / Math.max(0.2, d.enemyFire),
        ph: Math.random() * TAU, ly: y0,
      });
    }
    this.audio.play('wave');
  }

  // position along the wave's path in screen space
  fighterPath(e, dt) {
    const W = this.viewW, t = e.t - e.delay;
    const dir = -e.side; // screen direction of travel
    const sx0 = e.side > 0 ? W + 60 : -60;
    const u = e.speed * t;
    let sx = sx0 + dir * u, y = e.y0;
    switch (e.pattern) {
      case 'sine':
        y = e.y0 + Math.sin(t * 2.4 + e.k * 0.6) * 90;
        break;
      case 'swoop': {
        const f = clamp(u / (W + 120), 0, 1);
        const top = e.y0 < 300;
        y = (top ? PLAYER_Y_MIN + 10 : PLAYER_Y_MAX - 10) + (top ? 1 : -1) * Math.sin(f * Math.PI) * 300;
        break;
      }
      case 'loop': {
        const L1 = W * 0.42, R = 85, circ = TAU * R;
        if (u > L1 && u < L1 + circ) {
          const a = (u - L1) / R;
          const cx = sx0 + dir * L1, cy = e.y0 + (e.y0 < 300 ? R : -R);
          sx = cx + dir * Math.sin(a) * R;
          y = cy - (e.y0 < 300 ? 1 : -1) * Math.cos(a) * R;
        } else if (u >= L1 + circ) sx = sx0 + dir * (u - circ);
        break;
      }
      case 'zigzag': {
        const ph = (t * 0.9 + e.k * 0.1) % 1;
        y = e.y0 + (Math.abs(ph * 2 - 1) * 2 - 1) * 110;
        break;
      }
      case 'chase':
        e.ly += (this.player.y - e.ly) * Math.min(1, dt * 1.4);
        y = e.ly + Math.sin(t * 3 + e.k) * 20;
        sx = sx0 + dir * u * 1.15;
        break;
      case 'pincer': {
        const f = clamp(u / (W * 0.55), 0, 1);
        const from = e.k % 2 ? PLAYER_Y_MIN : PLAYER_Y_MAX;
        y = lerp(from, (PLAYER_Y_MIN + PLAYER_Y_MAX) / 2 + (e.k % 2 ? -20 : 20), Math.sin(f * Math.PI / 2));
        break;
      }
    }
    return { sx, y: clamp(y, HULL_Y0 - 40, HULL_Y1 + 40), done: e.side > 0 ? sx < -90 : sx > W + 90 };
  }

  updateEntities(dt) {
    const p = this.player, d = this.diff, h = this.hull;
    const playing = this.phase === 'play' && p.alive;
    // bolts
    for (const b of this.bolts) {
      const steps = 4;
      for (let s = 0; s < steps && b.life > 0; s++) {
        b.x += b.vx * dt / steps;
        if (h.solidAt(b.x, b.y)) {
          this.particles.sparks(b.x - Math.sign(b.vx) * 4, b.y, this.settings.colors.laser, 5, b.vx, 0);
          this.audio.play('clink', this.pan(b.x));
          b.life = 0;
          break;
        }
        for (const e of this.fighters) {
          if (!e.active || !e.alive) continue;
          if (Math.abs(e.x - b.x) < e.r + 6 && Math.abs(e.y - b.y) < e.r + 4) {
            b.life = 0;
            this.stats.hits++;
            this.hitFighter(e, b);
            break;
          }
        }
        if (b.life <= 0) break;
        for (const g of this.ground) {
          if (!g.alive) continue;
          if (Math.abs(g.x - b.x) < g.r && Math.abs(g.y - b.y) < g.r) {
            b.life = 0;
            this.stats.hits++;
            this.hitGround(g, b);
            break;
          }
        }
      }
      b.life -= dt;
    }
    this.bolts = this.bolts.filter((b) => b.life > 0 && b.x > this.cam.x - 200 && b.x < this.cam.x + this.viewW + 200);

    // fighters
    for (const e of this.fighters) {
      if (!e.alive) continue;
      e.t += dt;
      if (e.t < e.delay) continue;
      e.active = true;
      const pos = this.fighterPath(e, dt);
      const nx = this.cam.x + pos.sx;
      e.vx = (nx - e.x) / dt;
      e.vy = (pos.y - e.y) / dt;
      e.x = nx; e.y = pos.y;
      e.rot = ENEMY[e.type].spin ? e.rot + ENEMY[e.type].spin * dt : Math.atan2(e.vy, (pos.sx - (e.psx ?? pos.sx)) / dt || -e.side);
      e.psx = pos.sx;
      e.flash = Math.max(0, e.flash - dt * 6);
      if (pos.done) { e.alive = false; e.wave.gone++; continue; }
      // shooting
      if (playing && d.enemyFire > 0 && pos.sx > 40 && pos.sx < this.viewW - 40) {
        e.fireCd -= dt;
        if (e.fireCd <= 0) {
          e.fireCd = (1.6 + Math.random() * 2.4) / (d.enemyFire * (1 + this.def.loop * 0.2));
          if (e.type === 'warden') { for (const da of [-0.25, 0, 0.25]) this.enemyShot(e.x, e.y, da); } else if (Math.random() < 0.55) this.enemyShot(e.x, e.y, 0);
        }
      }
      // collision with the player
      if (playing && p.invuln <= 0 && !this.demo) {
        const hh = Math.abs(p.bank) > 0.75 ? 5 : 12;
        if (Math.abs(e.x - p.x) < e.r + 16 && Math.abs(e.y - p.y) < e.r + hh) {
          this.killFighter(e, false);
          this.killPlayer();
        }
      }
    }
    for (const w of this.waves) {
      if (w.done) continue;
      if (w.killed + w.gone >= w.count) {
        w.done = true;
        if (w.killed === w.count && !this.demo) {
          const pts = this.addScore(500 + 100 * w.count, undefined, undefined, false);
          this.stats.wavesCleared++;
          this.say(() => t('WAVE BONUS {n}', { n: pts }), '#ffe14d', 1.4);
          this.audio.play('waveBonus');
        }
      }
    }
    this.fighters = this.fighters.filter((e) => e.alive);
    this.waves = this.waves.filter((w) => !w.done);

    // ground installations: turrets and mine ports
    for (const g of this.ground) {
      if (!g.alive) continue;
      g.flash = Math.max(0, g.flash - dt * 6);
      if (g.type === 'dish') g.angle += dt * 1.2;
      if (g.type === 'turret') {
        const ta = Math.atan2(p.y - g.y, p.x - g.x);
        let da = ((ta - g.angle + Math.PI * 3) % TAU) - Math.PI;
        g.angle += clamp(da, -3 * dt, 3 * dt);
        if (playing && d.turretFire > 0 && Math.abs(p.x - g.x) < 620) {
          g.cd -= dt;
          if (g.cd <= 0) {
            g.cd = (1.5 + Math.random() * 1.4) / (d.turretFire * (1 + this.def.loop * 0.2));
            this.enemyShot(g.x + Math.cos(g.angle) * 18, g.y + Math.sin(g.angle) * 18, 0, g.angle);
          }
        }
      }
      if (g.type === 'mineport' && playing && Math.abs(p.x - g.x) < 900) {
        g.cd -= dt * d.mineRate;
        const maxMines = 3 + Math.floor(this.def.number / 2);
        if (g.cd <= 0 && this.mines.length < maxMines) {
          g.cd = 3.5 + Math.random() * 3;
          this.mines.push({ x: g.x, y: g.y, vx: 0, vy: 0, life: 7.5, r: 10, hp: 1, t: 0 });
          this.particles.add({ k: 'ring', x: g.x, y: g.y, r: 4, r1: 30, life: 0.4, color: '#ff3d5a' });
          this.audio.play('mine', this.pan(g.x));
        }
      }
    }

    // mines
    for (const m of this.mines) {
      m.t += dt;
      m.life -= dt;
      const sp = 250 * d.mineSpeed * (m.t < 0.6 ? 0.4 : 1);
      const dx = p.x - m.x, dy = p.y - m.y, dl = Math.hypot(dx, dy) || 1;
      m.vx += (dx / dl * sp - m.vx) * Math.min(1, dt * 1.8);
      m.vy += (dy / dl * sp - m.vy) * Math.min(1, dt * 1.8);
      m.x += m.vx * dt; m.y += m.vy * dt;
      for (const b of this.bolts) {
        if (b.life > 0 && Math.abs(b.x - m.x) < 14 && Math.abs(b.y - m.y) < 12) {
          b.life = 0; m.life = 0; m.killed = true;
          this.stats.hits++;
        }
      }
      if (playing && p.invuln <= 0 && !this.demo && Math.abs(m.x - p.x) < 24 && Math.abs(m.y - p.y) < (Math.abs(p.bank) > 0.75 ? 12 : 18)) {
        m.life = 0;
        this.killPlayer();
      }
      if (m.life <= 0) {
        this.explode(m.x, m.y, '#ff3d5a', 0.7, 'boom');
        if (m.killed) this.addScore(80, m.x, m.y);
      }
    }
    this.mines = this.mines.filter((m) => m.life > 0);

    // enemy shots
    for (const s of this.shots) {
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (h.solidAt(s.x, s.y)) { s.life = 0; this.particles.sparks(s.x, s.y, '#ff6a8a', 3, s.vx, s.vy); }
      if (playing && p.invuln <= 0 && !this.demo && Math.abs(s.x - p.x) < 18 && Math.abs(s.y - p.y) < (Math.abs(p.bank) > 0.75 ? 5 : 11)) {
        s.life = 0;
        this.killPlayer();
      }
    }
    this.shots = this.shots.filter((s) => s.life > 0);
  }

  enemyShot(x, y, da = 0, angle = null) {
    const p = this.player;
    const sp = 330 * this.diff.bulletSpeed;
    // lead the target a little
    const a = angle !== null ? angle : Math.atan2(p.y - y, (p.x + p.vx * 0.25) - x) + da;
    this.shots.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 3.5 });
    this.audio.play('enemyShot', this.pan(x));
  }

  hitFighter(e, b) {
    e.hp--;
    e.flash = 1;
    this.particles.sparks(b.x, b.y, '#ffd0da', 4, b.vx, 0);
    if (e.hp <= 0) this.killFighter(e, true);
    else this.audio.play('hit', this.pan(e.x));
  }

  killFighter(e, byPlayer) {
    if (!e.alive) return;
    e.alive = false;
    e.wave.killed++;
    const col = e.type === 'scythe' ? '#ffb347' : e.type === 'warden' ? '#b45aff' : '#ff4d6a';
    this.explode(e.x, e.y, col, e.type === 'warden' ? 1.4 : 0.9, 'boom', e.vx || 0, e.vy || 0);
    if (byPlayer) {
      this.stats.kills++;
      this.addScore(ENEMY[e.type].pts, e.x, e.y);
    }
  }

  hitGround(g, b) {
    g.hp--;
    g.flash = 1;
    this.particles.sparks(b.x, b.y, '#ffffff', 5, b.vx, 0);
    if (g.hp > 0) { this.audio.play('hit', this.pan(g.x)); return; }
    g.alive = false;
    this.stats.targets++;
    this.hull.scorch.push({ x: g.x + (Math.random() - 0.5) * 8, y: g.y + (Math.random() - 0.5) * 8, r: g.type === 'core' ? 44 : 30 });
    if (this.hull.scorch.length > 220) this.hull.scorch.shift();
    if (g.type === 'core') {
      this.coresLeft--;
      this.stats.cores++;
      this.explode(g.x, g.y, this.def.palette.glow, 2.4, 'core');
      this.shakeIt(0.7);
      if (this.settings.flashes) this.flash = Math.max(this.flash, 0.25);
      const pts = this.addScore(g.pts, g.x, g.y);
      this.particles.text(g.x, g.y - 40, t('CORE DESTROYED'), this.def.palette.glow, 18);
      const n = this.coresLeft;
      if (!this.landNow && n > 0) this.say(() => (n > 1 ? t('{n} CORES LEFT', { n }) : t('1 CORE LEFT')), this.def.palette.glow, 1.4);
      void pts;
    } else {
      this.explode(g.x, g.y, g.type === 'gen' ? this.def.palette.glow : '#ffb347', 1.2, 'boom');
      this.addScore(g.pts, g.x, g.y);
    }
  }

  // ---- landing, bonus and self-destruct -----------------------------------

  startLanding() {
    const p = this.player, rw = this.hull.runway;
    this.phase = 'landing';
    this.phaseT = 0;
    this.land = { x0: p.x, y0: p.y, v0: Math.max(250, Math.abs(p.vx)), stopX: rw.x1 - 70, cy: (rw.y0 + rw.y1) / 2 };
    this.audio.play('land');
    this.audio.setIntensity(0.3);
    this.say(() => t('TOUCHDOWN'), '#ffffff', 1.6);
    // the sky clears
    for (const e of this.fighters) if (e.active) this.explode(e.x, e.y, '#ff4d6a', 0.7, null);
    this.fighters.length = 0;
    this.waves.length = 0;
    for (const m of this.mines) this.explode(m.x, m.y, '#ff3d5a', 0.5, null);
    this.mines.length = 0;
    this.shots.length = 0;
  }

  updateLanding(dt) {
    const p = this.player, L = this.land;
    const dist = L.stopX - p.x;
    // decelerate to stop at stopX: v^2 = 2 a d
    const v = Math.max(0, Math.min(Math.abs(p.vx), Math.sqrt(Math.max(0, 2 * 900 * dist))));
    p.vx = v;
    p.x += p.vx * dt;
    p.y += (L.cy - p.y) * Math.min(1, dt * 3);
    p.bank += (0 - p.bank) * Math.min(1, dt * 6);
    p.scale = lerp(p.scale, 0.82, Math.min(1, dt * 2));
    p.landed = true;
    if (v < 4 && this.phaseT > 1.2) {
      p.vx = 0;
      this.startBonus();
    }
  }

  startBonus() {
    this.phase = 'bonus';
    this.phaseT = 0;
    const vals = [0, 0, 500, 1000, 1000, 2000, 3000, 5000];
    for (let i = vals.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [vals[i], vals[j]] = [vals[j], vals[i]]; }
    this.bonus = { vals, pos: 0, dir: 1, speed: 9 * this.diff.bonusSpeed * (1 + this.def.loop * 0.15), stopped: false, result: 0, resT: 0, lastCell: -1 };
    this.input.consume('fire');
  }

  updateBonus(dt) {
    const B = this.bonus;
    if (!B.stopped) {
      B.pos += B.dir * B.speed * dt;
      if (B.pos >= B.vals.length - 0.001) { B.pos = B.vals.length - 0.001; B.dir = -1; }
      if (B.pos <= 0) { B.pos = 0; B.dir = 1; }
      const cell = Math.floor(B.pos);
      if (cell !== B.lastCell) { B.lastCell = cell; this.audio.play('tick'); }
      const press = this.demo ? this.phaseT > 2 : (this.phaseT > 0.6 && (this.input.consume('fire') || this.input.consume('bank')));
      if (press || this.phaseT > 7) {
        B.stopped = true;
        B.cell = cell;
        B.result = B.vals[cell];
        if (B.result > 0) {
          B.award = this.addScore(B.result, undefined, undefined, false);
          this.audio.play('bonus');
        } else {
          B.award = 0;
          this.audio.play('nobonus');
        }
      }
    } else {
      B.resT += dt;
      if (B.resT > 1.6) this.startDestruct();
    }
  }

  startDestruct() {
    this.phase = 'destruct';
    this.phaseT = 0;
    this.audio.play('bigboom');
    this.audio.stopMusic();
    // bonuses
    const m = this.diff.scoreMult;
    const s = this.stats;
    const sum = {
      level: this.def.number, name: this.def.name, cls: this.def.cls,
      cores: `${s.cores}/${this.coresTotal}`, targets: `${s.targets}/${this.targetsTotal}`,
      kills: s.kills, waves: `${s.wavesCleared}/${s.waves}`,
      accuracy: s.shots ? Math.round(100 * s.hits / s.shots) : 0,
      bonusGame: this.bonus ? this.bonus.award || 0 : 0,
    };
    sum.landing = this.addScore(5000, undefined, undefined, false);
    sum.coreBonus = this.coresLeft === 0 ? this.addScore(10000, undefined, undefined, false) : 0;
    sum.timeBonus = this.timeLeft > 0 ? this.addScore(Math.floor(this.timeLeft) * 60, undefined, undefined, false) : 0;
    sum.perfect = s.deaths === 0 ? this.addScore(5000, undefined, undefined, false) : 0;
    sum.total = this.score;
    void m;
    this.summary = sum;
    this.totals.kills += s.kills; this.totals.shots += s.shots; this.totals.hits += s.hits;
    this.totals.targets += s.targets; this.totals.cores += s.cores;
  }

  updateDestruct(dt) {
    const t = this.phaseT, p = this.player, h = this.hull;
    const rate = 6 + t * 18;
    if (t < 3.2 && Math.random() < rate * dt) {
      for (let k = 0; k < 4; k++) {
        const x = this.cam.x + Math.random() * this.viewW;
        const y = HULL_Y0 + Math.random() * (HULL_Y1 - HULL_Y0);
        if (!h.onDeck(x, y)) continue;
        this.explode(x, y, Math.random() < 0.5 ? this.def.palette.glow : '#ffb347', 0.8 + Math.random() * 1.6, Math.random() < 0.4 ? 'boom' : null);
        if (Math.random() < 0.5) h.scorch.push({ x, y, r: 20 + Math.random() * 30 });
        break;
      }
    }
    this.shakeIt(0.25 + t * 0.15);
    // take off
    if (t > 1.8) {
      p.landed = false;
      p.scale = lerp(p.scale, 1, Math.min(1, dt * 3));
      p.vx = Math.min(MAX_V * 1.4, p.vx + 2200 * dt);
      p.x += p.vx * dt;
      if (Math.random() < 0.9) this.particles.trail(p.x - 26, p.y, this.settings.colors.shipAccent, -80, 0, 16);
    }
    if (t > 3.2 && !this.boomed) {
      this.boomed = true;
      if (this.settings.flashes) this.flash = 1;
      this.audio.play('bigboom');
      this.shakeIt(1.5);
      // the hull breaks up: hide it and scatter wreckage over the view
      this.hullGone = true;
      for (let k = 0; k < 14; k++) {
        const x = this.cam.x + Math.random() * this.viewW, y = HULL_Y0 + Math.random() * (HULL_Y1 - HULL_Y0);
        this.particles.explosion(x, y, Math.random() < 0.5 ? this.def.palette.glow : '#ffb347', 1.4 + Math.random());
      }
      for (let k = 0; k < 120; k++) {
        const x = this.cam.x + Math.random() * this.viewW, y = HULL_Y0 + Math.random() * (HULL_Y1 - HULL_Y0);
        const a = Math.random() * TAU, sp = 20 + Math.random() * 120;
        this.particles.add({ k: 'debris', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 4, s: 3 + Math.random() * 12, life: 3 + Math.random() * 4, color: Math.random() < 0.5 ? this.def.palette.wall : this.def.palette.deck });
      }
    }
    if (t > 4.2) {
      this.boomed = false;
      this.phase = 'clear';
      if (this.events.onLevelComplete) this.events.onLevelComplete(this.summary);
    }
  }

  result() {
    return {
      score: this.score, level: this.levelIndex + 1, startLevel: this.startLevel + 1,
      difficulty: this.diff.id, totals: this.totals,
    };
  }

  // ------------------------------------------------------------------ camera

  updateCamera(dt) {
    const p = this.player, W = this.viewW;
    let target = p.x - W / 2 + p.facing * W * 0.2 + p.vx * 0.1;
    if (this.phase === 'destruct' && this.phaseT > 1.8) target = this.cam.x;
    if (this.phase === 'landing') target = p.x - W * 0.55;
    this.cam.x += (target - this.cam.x) * Math.min(1, dt * 3.2);
    if (this.phase !== 'destruct' && this.phase !== 'clear') {
      // keep the ship well inside the view
      const lo = p.x - W * 0.88, hi = p.x - W * 0.12;
      this.cam.x = clamp(this.cam.x, lo, hi);
    }
  }

  // ------------------------------------------------------------------ render

  render(ctx, view) {
    const { scale, W, H, offY, chunkScale } = view;
    this.viewW = W;
    const time = this.time;
    let sx = 0, sy = 0;
    if (this.shake > 0) {
      sx = (Math.random() - 0.5) * 16 * this.shake;
      sy = (Math.random() - 0.5) * 16 * this.shake;
    }
    const camX = this.cam.x - sx;
    // background (screen space, covers the whole canvas)
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.bg.draw(ctx, camX, W, H, scale, time);

    // world space
    ctx.setTransform(scale, 0, 0, scale, -camX * scale, offY + sy * scale);
    const x0 = camX, x1 = camX + W;
    const h = this.hull;
    const cw = CHUNK_COLS * T;
    const ci0 = Math.max(0, Math.floor(x0 / cw)), ci1 = Math.min(h.chunkCount() - 1, Math.floor(x1 / cw));
    for (let ci = ci0; ci <= ci1 && !this.hullGone; ci++) {
      const ch = h.getChunk(ci, chunkScale);
      ctx.drawImage(ch.canvas, ch.x0, CY0, ch.canvas.width / chunkScale, ch.canvas.height / chunkScale);
    }
    // pre-render the next chunk in the direction of travel (one per frame)
    const ahead = this.player.facing > 0 ? ci1 + 1 : ci0 - 1;
    if (ahead >= 0 && ahead < h.chunkCount() && !h.hasChunk(ahead, chunkScale)) h.getChunk(ahead, chunkScale);
    if (!this.hullGone) {
      if (x1 > h.L - 60) h.drawStern(ctx);
      h.drawDynamic(ctx, x0, x1, time, this.landNow && this.phase === 'play', glowSprite);
      this.drawGround(ctx, x0, x1);
    }
    this.particles.draw(ctx, x0, x1, 'under');
    if (!this.hullGone) this.drawShadows(ctx, x0, x1);
    this.drawMines(ctx, x0, x1);
    this.drawFighters(ctx, x0, x1);
    this.drawPlayer(ctx);
    this.drawShots(ctx, x0, x1);
    this.particles.draw(ctx, x0, x1, 'over');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  drawGround(ctx, x0, x1) {
    const G = this.groundSpr, pal = this.def.palette, t = this.time;
    for (const g of this.ground) {
      if (g.x < x0 - 40 || g.x > x1 + 40) continue;
      if (!g.alive) { blit(ctx, G.wreck, g.x, g.y); continue; }
      switch (g.type) {
        case 'core': {
          blit(ctx, G.coreBase, g.x, g.y);
          const pulse = 0.7 + 0.3 * Math.sin(t * 4 + g.x);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = pulse;
          ctx.drawImage(glowSprite(pal.glow), g.x - 46, g.y - 46, 92, 92);
          ctx.globalAlpha = 1;
          ctx.fillStyle = g.flash > 0 ? '#ffffff' : pal.glow;
          ctx.beginPath(); ctx.arc(g.x, g.y, 9 + pulse * 3, 0, TAU); ctx.fill();
          // orbiting particles
          for (let k = 0; k < 3; k++) {
            const a = t * 2.4 + k * TAU / 3;
            ctx.drawImage(glowSprite(pal.glow), g.x + Math.cos(a) * 14 - 5, g.y + Math.sin(a) * 14 - 5, 10, 10);
          }
          ctx.restore();
          // health ring
          if (g.hp < g.maxHp) {
            ctx.strokeStyle = rgba(pal.glow, 0.8);
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(g.x, g.y, 30, -Math.PI / 2, -Math.PI / 2 + TAU * g.hp / g.maxHp); ctx.stroke();
          }
          break;
        }
        case 'turret':
          blit(ctx, G.turretBase, g.x, g.y);
          blit(ctx, G.turretGun, g.x, g.y, g.angle);
          break;
        case 'dish':
          blit(ctx, G.dishBase, g.x, g.y);
          blit(ctx, G.dish, g.x, g.y, g.angle);
          break;
        case 'mineport': {
          blit(ctx, G.mineport, g.x, g.y, t * 0.6);
          const a = 0.4 + 0.4 * Math.sin(t * 6 + g.x);
          ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = a;
          ctx.drawImage(glowSprite('#ff3d5a'), g.x - 14, g.y - 14, 28, 28);
          ctx.restore();
          break;
        }
        default:
          blit(ctx, G[g.type], g.x, g.y);
      }
      if (g.flash > 0) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = g.flash * 0.8;
        ctx.drawImage(glowSprite('#ffffff'), g.x - 26, g.y - 26, 52, 52);
        ctx.restore();
      }
    }
  }

  drawShadows(ctx, x0, x1) {
    const p = this.player, h = this.hull;
    if (p.alive && this.phase !== 'over') {
      const lift = 1 + p.alt * 1.5;
      const ox = 16 * lift * (p.landed ? 0.25 : 1), oy = 22 * lift * (p.landed ? 0.25 : 1);
      if (h.onDeck(p.x + ox, p.y + oy)) {
        const fx = p.flip > 0 ? Math.cos(Math.PI * p.flip) * p.flipFrom : p.facing;
        const fy = Math.max(0.16, Math.cos(p.bank * Math.PI / 2 * 0.95));
        blit(ctx, this.shipShadow, p.x + ox, p.y + oy, 0, fx * p.scale * (1 + p.alt * 0.2), fy * p.scale, 0.75 - p.alt * 0.3);
      }
    }
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    for (const e of this.fighters) {
      if (!e.active || e.x < x0 - 40 || e.x > x1 + 40) continue;
      if (!h.onDeck(e.x + 30, e.y + 38)) continue;
      ctx.beginPath(); ctx.ellipse(e.x + 30, e.y + 38, e.r * 0.9, e.r * 0.7, 0, 0, TAU); ctx.fill();
    }
  }

  drawMines(ctx, x0, x1) {
    for (const m of this.mines) {
      if (m.x < x0 - 30 || m.x > x1 + 30) continue;
      const blink = (m.t * 4) % 1 < 0.5;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = blink ? 0.9 : 0.45;
      ctx.drawImage(glowSprite('#ff3d5a'), m.x - 22, m.y - 22, 44, 44);
      ctx.restore();
      blit(ctx, this.enemySpr.mine, m.x, m.y, m.t * 3, 1, 1, m.life < 1 ? m.life : 1);
    }
  }

  drawFighters(ctx, x0, x1) {
    for (const e of this.fighters) {
      if (!e.active || e.x < x0 - 40 || e.x > x1 + 40) continue;
      const spr = this.enemySpr[e.type];
      blit(ctx, spr, e.x, e.y, e.rot);
      if (e.type === 'dart' || e.type === 'warden') {
        // engine glow behind
        const bx = e.x - Math.cos(e.rot) * e.r, by = e.y - Math.sin(e.rot) * e.r;
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(glowSprite('#ff8a3d'), bx - 9, by - 9, 18, 18);
        ctx.restore();
      }
      if (e.flash > 0) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = e.flash;
        ctx.drawImage(glowSprite('#ffffff'), e.x - e.r * 1.4, e.y - e.r * 1.4, e.r * 2.8, e.r * 2.8);
        ctx.restore();
      }
    }
  }

  drawPlayer(ctx) {
    const p = this.player;
    if (!p.alive || this.phase === 'over') return;
    if (p.invuln > 0 && !this.demo && Math.floor(this.time * 14) % 2 === 0 && this.phase === 'play') return;
    const c = this.settings.colors;
    const fx = p.flip > 0 ? Math.cos(Math.PI * p.flip) * p.flipFrom : p.facing;
    const fy = Math.max(0.16, Math.cos(p.bank * Math.PI / 2 * 0.95));
    const sc = p.scale * (1 + p.alt * 0.35);
    // engine flame
    if (!p.landed || this.phase === 'destruct') {
      const thrust = clamp(Math.abs(p.vx) / MAX_V, 0.15, 1);
      const ex = p.x - fx * 27 * sc;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const fl = (0.8 + Math.random() * 0.4) * thrust;
      ctx.globalAlpha = 0.9;
      ctx.drawImage(glowSprite(c.shipAccent), ex - 18 * fl - 8, p.y - 14, 36 * fl + 16, 28);
      const len = 30 * fl * sc;
      const g = ctx.createLinearGradient(ex, 0, ex - Math.sign(fx || 1) * len, 0);
      g.addColorStop(0, rgba('#ffffff', 0.95));
      g.addColorStop(0.3, rgba(c.shipAccent, 0.8));
      g.addColorStop(1, rgba(c.shipAccent, 0));
      ctx.fillStyle = g;
      for (const dy of [-3.5, 3.5]) {
        const yy = p.y + dy * fy * sc;
        ctx.beginPath();
        ctx.moveTo(ex, yy - 2.5 * fy);
        ctx.lineTo(ex - Math.sign(fx || 1) * len, yy);
        ctx.lineTo(ex, yy + 2.5 * fy);
        ctx.fill();
      }
      ctx.restore();
    }
    const flipMid = p.flip > 0 && Math.abs(Math.cos(Math.PI * p.flip)) < 0.45;
    blit(ctx, flipMid ? this.shipUnder : this.shipSprite, p.x, p.y, 0, fx * sc, fy * sc * (p.bank < 0 ? -1 : 1));
    if (Math.abs(p.bank) > 0.75) {
      // edge-on: a bright line along the wing
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.5;
      ctx.drawImage(glowSprite(c.shipAccent), p.x - 30, p.y - 6, 60, 12);
      ctx.restore();
    }
  }

  drawShots(ctx, x0, x1) {
    const c = this.settings.colors;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const b of this.bolts) {
      const tail = Math.sign(b.vx) * 46;
      ctx.strokeStyle = rgba(c.laser, 0.35);
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - tail, b.y); ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - tail * 0.7, b.y); ctx.stroke();
    }
    for (const s of this.shots) {
      if (s.x < x0 - 20 || s.x > x1 + 20) continue;
      ctx.drawImage(glowSprite('#ff3d6b'), s.x - 13, s.y - 13, 26, 26);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(s.x, s.y, 3, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ misc

  // remaining fraction of the level timer (for the HUD)
  timeFrac() { return clamp(this.timeLeft / this.timeLimit, 0, 1); }

  radarThumb(w, h) {
    if (!this.thumb || this.thumb.width !== w || this.thumb.height !== h) this.thumb = this.hull.thumbnail(w, h);
    return this.thumb;
  }
}

export { VIEW_H, CY1 };
