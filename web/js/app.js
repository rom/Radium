// Application shell: screens, menus, settings UI, the main loop and the
// glue between the game, the server and the arcade launcher.

import { DIFFICULTIES, difficulty, VIEW_H, MIN_VIEW_W, MAX_VIEW_W, STEP, clamp } from './config.js';
import { LEVELS, levelDef } from './game/levels.js';
import { loadSettings, saveSettings, resetSettings, ACTIONS, COLOR_PRESETS, keyLabel } from './settings.js';
import { Input } from './engine/input.js';
import { Audio } from './engine/audio.js';
import { Game } from './game/game.js';
import { drawHUD } from './game/hud.js';
import { api, qualifies } from './api.js';
import { arcade } from './arcade.js';
import { valid as validColor } from './engine/color.js';
import { t, N_, locale, pickLang, setLang, onLang, liveText } from './i18n.js';
import { mountFlags, showFlags } from './flags.js';

const QUALITY = {
  low: { dpr: 1, chunk: 1.25, pixels: 1920 * 1080 },
  medium: { dpr: 1.5, chunk: 2, pixels: 2560 * 1440 },
  high: { dpr: 2, chunk: 3, pixels: 3840 * 2160 },
  ultra: { dpr: 3, chunk: 4, pixels: 3840 * 2160 * 1.6 },
};
const QUALITY_LABELS = { low: N_('Low'), medium: N_('Medium'), high: N_('High'), ultra: N_('Ultra (4K)') };
const QUALITY_ORDER = ['auto', 'low', 'medium', 'high', 'ultra'];
const PARTICLE_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5];

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export class App {
  constructor() {
    this.settings = loadSettings();
    this.server = {};
    this.input = new Input(this.settings);
    this.audio = new Audio(this.settings);
    this.canvas = $('#game');
    this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.view = {};
    this.state = 'title';
    this.screenStack = [];
    this.tables = {};
    this.demo = null;
    this.game = null;
    this.acc = 0;
    this.last = performance.now();
    this.fps = 0;
    this.frames = 0;
    this.fpsT = 0;
    this.slowT = 0;
    this.autoQuality = 'high';
    this.levelChoice = 0;
  }

  async start() {
    setLang(pickLang(this.settings.lang)); // before the page is filled in
    mountFlags((code) => {
      this.settings.lang = code;
      saveSettings(this.settings);
    });
    onLang(() => this.langChanged());
    this.applyColors();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'playing') this.pause(); });
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });

    this.input.on((type, action, source) => this.onInput(type, action, source));
    this.input.setupTouch($('#touch'), () => this.togglePause());
    this.input.on((type, dev) => { if (type === 'device') this.updateTouch(); });
    this.bindUI();

    this.server = await api.config();
    if (this.server.exitURL) arcade.setServerExitURL(this.server.exitURL);
    if (this.server.title) document.title = this.server.title;
    if (!this.settings.difficulty) this.settings.difficulty = this.server.defaultDifficulty || 'normal';
    $$('[data-act="exit"]').forEach((b) => { b.hidden = !arcade.canExit(); liveText(b, () => arcade.exitLabel()); });
    if (arcade.framed || !document.fullscreenEnabled) $$('[data-hide-framed]').forEach((b) => { b.hidden = true; });
    this.refreshTitle();
    this.startDemo();
    this.show('title');
    this.loadScores();
    requestAnimationFrame((now) => this.loop(now));
  }

  // Text the app fills in itself; the rest follows by itself (i18n.js).
  langChanged() {
    for (const g of [this.game, this.demo]) if (g) g.hull.dropChunks();
    this.refreshSels();
    this.showStatus();
    const scr = this.current();
    if (scr === 'scores') this.renderScores();
    if (scr === 'settings') this.renderSettings();
    if (scr === 'help') this.renderHelp();
    if (scr === 'clear') this.renderClear();
  }

  // ------------------------------------------------------------------ view

  quality() {
    const q = this.settings.quality === 'auto' ? this.autoQuality : this.settings.quality;
    return QUALITY[q] || QUALITY.high;
  }

  resize() {
    const q = this.quality();
    const cw = window.innerWidth, ch = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, q.dpr);
    if (cw * ch * dpr * dpr > q.pixels) dpr = Math.sqrt(q.pixels / (cw * ch));
    const w = Math.max(320, Math.round(cw * dpr)), h = Math.max(200, Math.round(ch * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    let scale = h / VIEW_H;
    let W = w / scale;
    if (W < MIN_VIEW_W) { scale = w / MIN_VIEW_W; W = MIN_VIEW_W; }
    if (W > MAX_VIEW_W) { scale = w / MAX_VIEW_W; W = MAX_VIEW_W; }
    const H = h / scale;
    const offY = ((H - VIEW_H) / 2) * scale;
    const chunkScale = Math.round(Math.min(scale, q.chunk) * 4) / 4 || 1;
    this.view = { ...this.view, scale, W, H, offY, chunkScale, cssUnit: W / cw };
    $('#rotate').hidden = !(ch > cw * 1.1 && ('ontouchstart' in window));
    this.updateTouch();
  }

  // ------------------------------------------------------------------ loop

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > 0.25) dt = 0.25;
    this.frames++;
    this.fpsT += dt;
    if (this.fpsT >= 0.5) {
      this.fps = Math.round(this.frames / this.fpsT);
      this.frames = 0;
      this.fpsT = 0;
      this.adaptQuality();
    }
    this.input.poll();
    const g = this.state === 'title' || this.state === 'menu' ? this.demo : this.game;
    const running = this.state === 'playing' || this.state === 'title' || this.state === 'menu' || (this.state === 'clear' && false);
    if (g && running) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= STEP && n < 12) {
        g.update(STEP);
        this.acc -= STEP;
        n++;
      }
      if (n >= 12) this.acc = 0;
    } else this.acc = 0;
    if (this.state === 'playing' && this.input.consume('pause')) this.pause();
    if (this.input.consume('mute')) this.toggleMute();
    this.input.endFrame();
    if (g) {
      g.render(this.ctx, this.view);
      this.view.flags = this.state === 'playing' ? 0 : 42 * this.view.cssUnit;
      drawHUD(this.ctx, g, this.view, this.settings.showFps ? { fps: this.fps } : null);
    }
  }

  adaptQuality() {
    if (this.settings.quality !== 'auto' || this.state !== 'playing') return;
    if (this.fps && this.fps < 45) this.slowT += 0.5; else this.slowT = Math.max(0, this.slowT - 0.25);
    if (this.slowT >= 3) {
      this.slowT = 0;
      const order = ['high', 'medium', 'low'];
      const i = order.indexOf(this.autoQuality);
      if (i < order.length - 1) {
        this.autoQuality = order[i + 1];
        this.resize();
      }
    }
  }

  // ------------------------------------------------------------------ games

  hiScore(diff) {
    const t = this.tables[diff] || [];
    return t.length ? t[0].score : 0;
  }

  startDemo() {
    if (this.server.attract === false) { this.demo = null; return; }
    const lvl = Math.floor(Math.random() * LEVELS.length);
    this.demo = new Game({ settings: this.settings, audio: this.silentAudio(), input: this.input, diff: difficulty('normal'), level: lvl, demo: true });
    this.demo.player.invuln = 1e9;
  }

  silentAudio() {
    return { play() {}, startMusic() {}, stopMusic() {}, setIntensity() {} };
  }

  async newGame() {
    const diff = difficulty(this.settings.difficulty);
    this.audio.unlock();
    this.audio.play('start');
    this.token = '';
    const level = this.levelChoice;
    this.tokenPromise = api.session(diff.id, level + 1).then((t) => { this.token = t; });
    this.game = new Game({
      settings: this.settings, audio: this.audio, input: this.input, diff, level,
      extraLives: this.server.extraLives || 0, hiScore: this.hiScore(diff.id),
      events: {
        onGameOver: (r) => this.gameOver(r),
        onLevelComplete: (s) => this.levelClear(s),
      },
    });
    this.demo = null;
    this.state = 'playing';
    this.hideScreens();
    this.updateTouch();
    this.canvas.focus();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.audio.stopMusic();
    this.show('pause');
    this.updateTouch();
  }

  resume() {
    if (!this.game) return;
    this.state = 'playing';
    this.hideScreens();
    this.audio.startMusic(this.game.def.music, this.game.landNow ? 1 : 0.7);
    this.input.releaseAll();
    this.updateTouch();
  }

  togglePause() {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
  }

  toggleMute() {
    const m = this.audio.toggleMute();
    this.toast(() => (m ? t('Sound off') : t('Sound on')));
  }

  levelClear(sum) {
    this.state = 'clear';
    const s = this.settings, d = this.game.diff.id;
    const next = this.game.levelIndex + 2;
    s.unlockedBy = s.unlockedBy || {};
    s.unlockedBy[d] = Math.max(s.unlockedBy[d] || 1, Math.min(LEVELS.length, next));
    saveSettings(s);
    this.clearSum = sum;
    this.renderClear();
    this.show('clear');
    this.updateTouch();
  }

  renderClear() {
    const sum = this.clearSum;
    const el = $('#screen-clear');
    $('.clear-name', el).textContent = t(sum.name);
    const rows = [
      [t('Cores destroyed'), sum.cores], [t('Deck targets'), sum.targets], [t('Fighters'), sum.kills],
      [t('Waves wiped out'), sum.waves], [t('Accuracy'), sum.accuracy + '%'],
      [t('Landing'), '+' + sum.landing, 'bonus'], [t('Reactor overload'), '+' + sum.bonusGame, 'bonus'],
    ];
    if (sum.coreBonus) rows.push([t('All cores'), '+' + sum.coreBonus, 'bonus']);
    if (sum.timeBonus) rows.push([t('Time left'), '+' + sum.timeBonus, 'bonus']);
    if (sum.perfect) rows.push([t('No ships lost'), '+' + sum.perfect, 'bonus']);
    $('.stats', el).innerHTML = '';
    for (const [k, v, cls] of rows) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v; if (cls) dd.className = cls;
      $('.stats', el).append(dt, dd);
    }
    $('.clear-total', el).textContent = String(sum.total).padStart(8, '0');
    const nextDef = levelDef(this.game.levelIndex + 1);
    $('[data-act="continue"]', el).textContent = t('Next: {name}', { name: t(nextDef.name) });
  }

  continueGame() {
    if (!this.game) return;
    this.game.nextLevel();
    this.state = 'playing';
    this.hideScreens();
    this.updateTouch();
  }

  async gameOver(result) {
    this.state = 'over';
    this.result = result;
    this.updateTouch();
    await this.loadScores();
    const table = this.tables[result.difficulty] || [];
    const rank = qualifies(table, result.score, 10);
    const el = $('#screen-over');
    $('.final', el).textContent = String(result.score).padStart(8, '0');
    $('.entry', el).hidden = !rank;
    $('.after', el).hidden = !!rank;
    if (rank) {
      liveText($('.rank', el), () => t('New top 10 entry — rank {rank} on {difficulty}', { rank, difficulty: t(difficulty(result.difficulty).label) }));
      const inp = $('.name', el);
      inp.maxLength = this.server.maxNameLength || 12;
      inp.value = this.settings.name || '';
      this.buildKeyboard();
      this.show('over');
      setTimeout(() => {
        if (this.input.lastDevice === 'gamepad') this.focusEl($('.vkbd button', el));
        else { inp.focus(); inp.select(); }
      }, 60);
    } else {
      liveText($('.over-note', el), result.score > 0 ? () => t('Not quite enough for the top 10 this time.') : null);
      this.show('over');
      this.submitScore('');
    }
  }

  async submitScore(name) {
    const r = this.result;
    if (!r || r.submitted) return;
    r.submitted = true;
    if (this.tokenPromise) await this.tokenPromise;
    const res = await api.submit({ name, score: r.score, level: r.level, difficulty: r.difficulty, token: this.token || '' });
    const el = $('#screen-over');
    if (name) {
      $('.entry', el).hidden = true;
      $('.after', el).hidden = false;
      if (res && res.stored) {
        liveText($('.over-note', el), () => (res.local ? t('Saved: rank {rank} (offline, this device only).', { rank: res.rank }) : t('Saved: rank {rank}.', { rank: res.rank })));
        this.myEntry = { name, score: r.score, difficulty: r.difficulty };
        await this.loadScores();
        this.scoreTab = r.difficulty;
        this.show('scores', true);
      } else {
        liveText($('.over-note', el), () => (res && res.error ? t('The server did not accept the score: {error}.', { error: t(res.error) }) : t('The score could not be saved.')));
        this.focusFirst();
      }
    }
  }

  quitRun() {
    if (this.game && this.game.score > 0 && this.state === 'paused') {
      this.game.phase = 'over';
      this.audio.stopMusic();
      this.gameOver(this.game.result());
      return;
    }
    this.toTitle();
  }

  toTitle() {
    this.audio.stopMusic();
    this.game = null;
    this.state = 'title';
    this.screenStack = [];
    this.startDemo();
    this.refreshTitle();
    this.show('title');
    this.updateTouch();
  }

  async loadScores() {
    this.tables = await api.scores();
    this.showStatus();
    return this.tables;
  }

  showStatus() {
    $('#screen-title .status').textContent = `${api.online ? t('Online') : t('Offline')} · v${this.server.version || t('local')}`;
  }

  // ------------------------------------------------------------------ input

  onInput(type, action, source) {
    if (type === 'press' && action === 'pause' && (this.state === 'paused')) {
      // Esc / P / Start on the pause screen resumes (but Esc also goes back
      // from sub screens)
      if (this.current() === 'pause') { this.resume(); return; }
    }
    if (type !== 'menu') return;
    if (this.state === 'playing') return;
    if (this.input.capture) return;
    const scr = this.current();
    if (!scr) return;
    switch (action) {
      case 'up': case 'down': case 'left': case 'right':
        this.navigate(action);
        break;
      case 'ok': {
        const el = document.activeElement;
        if (source === 'keyboard' && el && el.tagName === 'INPUT') return;
        if (el && el.closest('#ui')) {
          if (el.matches('.sel')) this.spin(el, 1);
          else if (el.tagName === 'BUTTON') el.click();
        } else if (scr === 'title') this.act('play');
        break;
      }
      case 'back':
        if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
        this.back();
        break;
      case 'pause':
        if (scr === 'pause') this.resume();
        break;
    }
  }

  focusables() {
    const scr = $(`[data-screen="${this.current()}"]`);
    if (!scr) return [];
    return $$('button:not([hidden]), .sel, input', scr).filter((e) => {
      if (e.closest('[hidden]')) return false;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
  }

  focusEl(el) {
    if (!el) return;
    el.focus({ preventScroll: false });
    $$('.focus').forEach((x) => x.classList.remove('focus'));
    if (this.input.lastDevice !== 'touch') el.classList.add('focus');
    this.audio.play('menu');
  }

  focusFirst() {
    const f = this.focusables();
    const p = f.find((e) => e.classList.contains('primary')) || f[0];
    if (p) { p.focus({ preventScroll: true }); $$('.focus').forEach((x) => x.classList.remove('focus')); if (this.input.lastDevice !== 'touch') p.classList.add('focus'); }
  }

  navigate(dir) {
    const cur = document.activeElement;
    const list = this.focusables();
    if (!list.length) return;
    if (!cur || !list.includes(cur)) { this.focusFirst(); return; }
    if ((dir === 'left' || dir === 'right') && cur.matches('.sel')) { this.spin(cur, dir === 'left' ? -1 : 1); return; }
    if ((dir === 'left' || dir === 'right') && cur.type === 'range') {
      const step = parseFloat(cur.step) || 0.05;
      cur.value = clamp(parseFloat(cur.value) + (dir === 'left' ? -step : step), parseFloat(cur.min), parseFloat(cur.max));
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if ((dir === 'left' || dir === 'right') && cur.tagName === 'INPUT' && cur.type === 'text') return;
    // spatial navigation: nearest element in the pressed direction
    const r0 = cur.getBoundingClientRect();
    const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    let best = null, bd = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = x - cx, dy = y - cy;
      let ok = false, d = 0;
      if (dir === 'up') { ok = dy < -4; d = -dy + Math.abs(dx) * 2.5; }
      if (dir === 'down') { ok = dy > 4; d = dy + Math.abs(dx) * 2.5; }
      if (dir === 'left') { ok = dx < -4; d = -dx + Math.abs(dy) * 3; }
      if (dir === 'right') { ok = dx > 4; d = dx + Math.abs(dy) * 3; }
      if (ok && d < bd) { bd = d; best = el; }
    }
    if (!best && (dir === 'down' || dir === 'up')) {
      const i = list.indexOf(cur);
      best = list[(i + (dir === 'down' ? 1 : list.length - 1)) % list.length];
    }
    if (best) this.focusEl(best);
  }

  // ------------------------------------------------------------------ screens

  current() { return this.screenStack[this.screenStack.length - 1]; }

  hideScreens() {
    $$('#ui .screen').forEach((s) => { s.hidden = true; });
    this.screenStack = [];
  }

  show(name, replace = false) {
    if (replace) this.screenStack.pop();
    if (name === 'title' || name === 'pause' || name === 'clear' || name === 'over') this.screenStack = [name];
    else this.screenStack.push(name);
    $$('#ui .screen').forEach((s) => { s.hidden = s.dataset.screen !== name; });
    if (name === 'scores') this.renderScores();
    if (name === 'settings') this.renderSettings();
    if (name === 'help') this.renderHelp();
    if (name === 'title') this.refreshTitle();
    if (this.state === 'title' && name !== 'title') this.state = 'menu';
    if (name === 'title' && this.state === 'menu') this.state = 'title';
    if (name !== 'over') setTimeout(() => this.focusFirst(), 30);
  }

  back() {
    const cur = this.current();
    if (cur === 'title') return;
    if (cur === 'pause') { this.resume(); return; }
    if (cur === 'clear') { this.continueGame(); return; }
    if (cur === 'over') return;
    this.audio.play('back');
    this.screenStack.pop();
    const prev = this.current() || (this.game ? 'pause' : 'title');
    this.screenStack.pop();
    this.show(prev);
  }

  act(a, el) {
    this.audio.unlock();
    switch (a) {
      case 'play': this.audio.play('select'); this.newGame(); break;
      case 'scores': this.audio.play('select'); this.loadScores().then(() => this.renderScores()); this.scoreTab = this.scoreTab || this.settings.difficulty; this.show('scores'); break;
      case 'settings': this.audio.play('select'); this.show('settings'); break;
      case 'help': this.audio.play('select'); this.show('help'); break;
      case 'back': this.back(); break;
      case 'resume': this.resume(); break;
      case 'quit': this.quitRun(); break;
      case 'continue': this.continueGame(); break;
      case 'again': this.game = null; this.newGame(); break;
      case 'title': this.toTitle(); break;
      case 'exit': this.audio.stopMusic(); arcade.exit(); break;
      case 'fullscreen':
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
        break;
      case 'reset':
        Object.assign(this.settings, resetSettings(this.settings));
        this.input.settings = this.settings;
        this.audio.settings = this.settings;
        this.settingsChanged(true);
        this.renderSettings();
        break;
      case 'submit': {
        const inp = $('#screen-over .name');
        const name = inp.value.trim().slice(0, inp.maxLength);
        if (!name) { inp.focus(); return; }
        this.settings.name = name;
        saveSettings(this.settings);
        this.submitScore(name);
        break;
      }
    }
    void el;
  }

  bindUI() {
    $('#ui').addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (b) { e.preventDefault(); this.act(b.dataset.act, b); return; }
      const arrow = e.target.closest('.sel-arrow');
      const sel = e.target.closest('.sel');
      if (sel) { this.spin(sel, arrow ? Number(arrow.dataset.dir) : 1); sel.focus(); }
    });
    $('#ui').addEventListener('pointerover', (e) => {
      const f = e.target.closest('button, .sel');
      if (f && this.input.lastDevice !== 'touch') { $$('.focus').forEach((x) => x.classList.remove('focus')); }
    });
  }

  spin(sel, dir) {
    const k = sel.dataset.sel;
    const s = this.settings;
    const cycle = (arr, cur) => arr[(arr.indexOf(cur) + dir + arr.length) % arr.length];
    switch (k) {
      case 'difficulty':
        s.difficulty = cycle(DIFFICULTIES.map((d) => d.id), s.difficulty);
        this.levelChoice = Math.min(this.levelChoice, this.maxLevel() - 1);
        break;
      case 'level': {
        const max = this.maxLevel();
        this.levelChoice = (this.levelChoice + dir + max) % max;
        break;
      }
      case 'quality': s.quality = cycle(QUALITY_ORDER, s.quality); this.resize(); for (const g of [this.game, this.demo]) if (g) g.applySettings(); break;
      case 'particles': s.particles = cycle(PARTICLE_STEPS, s.particles); for (const g of [this.game, this.demo]) if (g) g.applySettings(); break;
      case 'touch': s.touch = cycle(['auto', 'on', 'off'], s.touch); this.updateTouch(); break;
      case 'touchSize': s.touchSize = cycle([0.8, 0.9, 1, 1.15, 1.3, 1.5], s.touchSize); this.updateTouch(); break;
      case 'gamepadDeadzone': s.gamepadDeadzone = cycle([0.15, 0.2, 0.25, 0.3, 0.4, 0.5], s.gamepadDeadzone); break;
    }
    this.audio.play('menu');
    saveSettings(s);
    this.refreshSels();
  }

  maxLevel() {
    if (this.server.unlockAllLevels) return LEVELS.length;
    const s = this.settings;
    const un = (s.unlockedBy && s.unlockedBy[s.difficulty]) || 1;
    return clamp(Math.max(un, this.server.startLevel || 1), 1, LEVELS.length);
  }

  refreshSels() {
    const s = this.settings;
    const d = difficulty(s.difficulty);
    const set = (k, v, blurb) => $$(`.sel[data-sel="${k}"]`).forEach((el) => {
      $('.sel-value', el).textContent = v;
      const b = $('.sel-blurb', el);
      if (b) b.textContent = blurb || '';
    });
    set('difficulty', t(d.label), `${t(d.blurb)}  · ${d.lives === 1 ? t('1 ship') : t('{n} ships', { n: d.lives })} · ${t('score ×{n}', { n: d.scoreMult.toLocaleString(locale()) })}`);
    const lv = levelDef(this.levelChoice);
    const max = this.maxLevel();
    set('level', `${String(lv.number).padStart(2, '0')} ${t(lv.name)}${max < LEVELS.length ? ` (${max}/${LEVELS.length})` : ''}`);
    set('quality', s.quality === 'auto' ? t('Auto ({quality})', { quality: t(QUALITY_LABELS[this.autoQuality]).toLowerCase() }) : t(QUALITY_LABELS[s.quality]));
    set('particles', Math.round(s.particles * 100) + '%');
    set('touch', { auto: t('Automatic'), on: t('Always'), off: t('Never') }[s.touch]);
    set('touchSize', Math.round(s.touchSize * 100) + '%');
    set('gamepadDeadzone', Math.round(s.gamepadDeadzone * 100) + '%');
  }

  refreshTitle() {
    this.levelChoice = Math.min(this.levelChoice, this.maxLevel() - 1);
    this.refreshSels();
  }

  // ------------------------------------------------------------------ settings

  applyColors() {
    const c = this.settings.colors;
    const root = document.documentElement.style;
    root.setProperty('--accent', validColor(c.ui) ? c.ui : '#39ffb0');
    root.setProperty('--hud', validColor(c.hud) ? c.hud : '#7dffcf');
  }

  settingsChanged(colors) {
    saveSettings(this.settings);
    this.audio.applyVolumes();
    if (colors) {
      this.applyColors();
      for (const g of [this.game, this.demo]) if (g) g.applySettings();
    }
    this.updateTouch();
    this.refreshSels();
  }

  renderSettings() {
    const el = $('#screen-settings');
    const s = this.settings;
    const tab = this.settingsTab || 'controls';
    $$('.tab', el).forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
      b.onclick = () => { this.settingsTab = b.dataset.tab; this.renderSettings(); };
    });
    $$('.tab-body', el).forEach((b) => { b.hidden = b.dataset.body !== tab; });
    // key bindings
    const tb = $('.binds tbody', el);
    tb.innerHTML = '';
    for (const a of ACTIONS) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.textContent = t(a.label);
      tr.append(td);
      for (let slot = 0; slot < 2; slot++) {
        const c = document.createElement('td');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'key-slot';
        b.textContent = keyLabel(s.keys[a.id][slot]);
        b.addEventListener('click', () => this.captureKey(a.id, slot, b));
        c.append(b);
        tr.append(c);
      }
      tb.append(tr);
    }
    // colour presets
    const pr = $('.presets', el);
    pr.innerHTML = '';
    for (const [id, p] of Object.entries(COLOR_PRESETS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'preset' + (s.colors.preset === id ? ' active' : '');
      const i = document.createElement('i');
      i.style.background = p.shipAccent;
      i.style.color = p.shipAccent;
      b.append(i, document.createTextNode(t(p.label)));
      b.addEventListener('click', () => {
        s.colors = { ...p, preset: id };
        this.settingsChanged(true);
        this.renderSettings();
      });
      pr.append(b);
    }
    $$('input[data-color]', el).forEach((inp) => {
      inp.value = s.colors[inp.dataset.color];
      inp.oninput = () => {
        s.colors[inp.dataset.color] = inp.value;
        s.colors.preset = '';
        this.settingsChanged(true);
      };
    });
    $$('[data-toggle]', el).forEach((b) => {
      b.classList.toggle('on', !!s[b.dataset.toggle]);
      b.onclick = () => {
        s[b.dataset.toggle] = !s[b.dataset.toggle];
        b.classList.toggle('on', !!s[b.dataset.toggle]);
        this.audio.play('menu');
        this.settingsChanged(false);
      };
    });
    $$('input[data-range]', el).forEach((inp) => {
      inp.value = s[inp.dataset.range];
      inp.oninput = () => {
        s[inp.dataset.range] = parseFloat(inp.value);
        this.settingsChanged(false);
      };
    });
    this.refreshSels();
  }

  captureKey(action, slot, btn) {
    btn.classList.add('listening');
    btn.textContent = t('Press a key…');
    this.input.capture = (code) => {
      btn.classList.remove('listening');
      const s = this.settings;
      if (code === 'Delete' || code === 'Backspace') {
        s.keys[action][slot] = '';
      } else if (code !== 'Escape' || action === 'pause') {
        // a key does one thing only
        for (const a in s.keys) s.keys[a] = s.keys[a].map((k) => (k === code ? '' : k));
        s.keys[action][slot] = code;
      }
      this.settingsChanged(false);
      this.renderSettings();
      const again = $$('#screen-settings .key-slot')[ACTIONS.findIndex((a) => a.id === action) * 2 + slot];
      if (again) this.focusEl(again);
    };
  }

  renderHelp() {
    const ul = $('#screen-help .keys');
    ul.innerHTML = '';
    for (const a of ACTIONS) {
      const li = document.createElement('li');
      const keys = this.settings.keys[a.id].filter(Boolean).map(keyLabel).join(' / ') || '—';
      const sp = document.createElement('span');
      sp.textContent = t(a.label);
      const b = document.createElement('b');
      b.textContent = keys;
      li.append(sp, b);
      ul.append(li);
    }
  }

  renderScores() {
    const el = $('#screen-scores');
    const tabs = $('.tabs', el);
    const cur = this.scoreTab || this.settings.difficulty;
    tabs.innerHTML = '';
    for (const d of DIFFICULTIES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab' + (d.id === cur ? ' active' : '');
      b.textContent = t(d.label);
      b.addEventListener('click', () => { this.scoreTab = d.id; this.renderScores(); this.focusEl($$('.tab', el).find((x) => x.textContent === t(d.label))); });
      tabs.append(b);
    }
    const body = $('tbody', el);
    body.innerHTML = '';
    const list = (this.tables[cur] || []).slice(0, 10);
    if (!list.length) {
      const tr = document.createElement('tr');
      tr.className = 'empty';
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = t('No scores yet. Be the first.');
      tr.append(td);
      body.append(tr);
    }
    list.forEach((e, i) => {
      const tr = document.createElement('tr');
      if (this.myEntry && e.name === this.myEntry.name && e.score === this.myEntry.score && cur === this.myEntry.difficulty) tr.className = 'me';
      const cells = [
        [String(i + 1), 'rank'], [e.name, ''], [String(e.score).replace(/\B(?=(\d{3})+(?!\d))/g, ' '), 'num'],
        [String(e.level).padStart(2, '0'), 'num'], [e.date ? new Date(e.date).toLocaleDateString(locale()) : '', 'date'],
      ];
      for (const [v, c] of cells) {
        const td = document.createElement('td');
        td.textContent = v;
        if (c) td.className = c;
        tr.append(td);
      }
      body.append(tr);
    });
    $('.scores-note', el).textContent = api.online ? '' : t('Offline: showing scores saved on this device.');
  }

  buildKeyboard() {
    const kb = $('#screen-over .vkbd');
    if (kb.childElementCount) return;
    const inp = $('#screen-over .name');
    const keys = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.!'.split('');
    for (const k of keys) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = k;
      b.addEventListener('click', () => { if (inp.value.length < inp.maxLength) inp.value += k; this.audio.play('menu'); });
      kb.append(b);
    }
    const sp = document.createElement('button');
    sp.type = 'button'; sp.className = 'wide'; liveText(sp, () => t('Space'));
    sp.addEventListener('click', () => { if (inp.value.length < inp.maxLength) inp.value += ' '; });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'wide'; liveText(del, () => '⌫ ' + t('Delete'));
    del.addEventListener('click', () => { inp.value = inp.value.slice(0, -1); this.audio.play('back'); });
    const ok = document.createElement('button');
    ok.type = 'button'; ok.className = 'wide'; ok.textContent = 'OK';
    ok.addEventListener('click', () => this.act('submit'));
    kb.append(sp, del, ok);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.act('submit'); } });
  }

  // ------------------------------------------------------------------ touch

  updateTouch() {
    showFlags(this.state !== 'playing');
    const s = this.settings;
    const el = $('#touch');
    if (!el) return;
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const want = s.touch === 'on' || (s.touch === 'auto' && (coarse || this.input.lastDevice === 'touch'));
    el.hidden = !(want && this.state === 'playing');
    el.style.setProperty('--ts', s.touchSize);
    el.classList.toggle('left-handed', !!s.leftHanded);
    this.input.touchActive = !el.hidden;
  }

  toast(msg) {
    const g = this.game || this.demo;
    if (g && this.state === 'playing') g.say(msg, '#ffffff', 1);
  }
}
