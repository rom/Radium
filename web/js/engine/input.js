// Input: keyboard (rebindable), gamepad (standard mapping) and touch
// controls, merged into one set of game actions.

const MENU_KEYS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
  Enter: 'ok', NumpadEnter: 'ok', Space: 'ok', Escape: 'back', Backspace: 'back',
};

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.down = new Set();        // physical key codes held
    this.actions = {};            // action -> held
    this.pressed = {};            // action -> pressed since last frame
    this.analog = { x: 0, y: 0 }; // stick / touch joystick
    this.touchActive = false;
    this.touchState = { x: 0, y: 0, fire: false, bank: false };
    this.padPrev = {};
    this.listeners = new Set();   // (type, action, source) for menus / global keys
    this.lastDevice = 'keyboard';
    this.capture = null;          // key rebinding callback
    this.padConnected = false;

    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });
    window.addEventListener('gamepadconnected', () => { this.padConnected = true; this.emit('device', 'gamepad'); });
    window.addEventListener('gamepaddisconnected', () => { this.padConnected = this.pads().length > 0; });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, action, source) { for (const fn of this.listeners) fn(type, action, source); }

  releaseAll() {
    this.down.clear();
    this.touchState = { x: 0, y: 0, fire: false, bank: false };
    this.analog = { x: 0, y: 0 };
  }

  actionFor(code) {
    const keys = this.settings.keys;
    for (const a in keys) if (keys[a].includes(code)) return a;
    return null;
  }

  onKey(e, isDown) {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (this.capture) {
      if (isDown) {
        e.preventDefault();
        e.stopPropagation();
        const cb = this.capture;
        this.capture = null;
        cb(e.code);
      }
      return;
    }
    this.lastDevice = 'keyboard';
    const action = this.actionFor(e.code);
    if (action || MENU_KEYS[e.code]) {
      if (e.code !== 'Escape' || action) e.preventDefault();
    }
    if (isDown) {
      if (e.repeat) {
        if (MENU_KEYS[e.code] && ['up', 'down', 'left', 'right'].includes(MENU_KEYS[e.code])) this.emit('menu', MENU_KEYS[e.code], 'keyboard');
        return;
      }
      this.down.add(e.code);
      if (action) { this.pressed[action] = true; this.emit('press', action, 'keyboard'); }
      if (MENU_KEYS[e.code]) this.emit('menu', MENU_KEYS[e.code], 'keyboard');
    } else {
      this.down.delete(e.code);
      if (action) this.emit('release', action, 'keyboard');
    }
  }

  pads() {
    const out = [];
    const list = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of list) if (p && p.connected) out.push(p);
    return out;
  }

  // Called once per frame before the game update.
  poll() {
    const act = { left: false, right: false, up: false, down: false, fire: false, bank: false, pause: false, mute: false };
    for (const a in this.settings.keys) {
      for (const c of this.settings.keys[a]) if (c && this.down.has(c)) act[a] = true;
    }
    let ax = 0, ay = 0;

    // gamepads
    const dz = this.settings.gamepadDeadzone || 0.3;
    const pad = {};
    for (const p of this.pads()) {
      const b = (i) => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5));
      const x = p.axes[0] || 0, y = p.axes[1] || 0;
      if (Math.abs(x) > dz) ax = x;
      if (Math.abs(y) > dz) ay = y;
      pad.left = pad.left || b(14) || x < -dz;
      pad.right = pad.right || b(15) || x > dz;
      pad.up = pad.up || b(12) || y < -dz;
      pad.down = pad.down || b(13) || y > dz;
      pad.fire = pad.fire || b(0) || b(2) || b(7) || b(5);
      pad.bank = pad.bank || b(1) || b(3) || b(6) || b(4);
      pad.pause = pad.pause || b(9);
      pad.ok = pad.ok || b(0);
      pad.back = pad.back || b(1);
    }
    for (const k of ['left', 'right', 'up', 'down', 'fire', 'bank', 'pause']) if (pad[k]) act[k] = true;
    for (const k of ['left', 'right', 'up', 'down', 'fire', 'bank', 'pause', 'ok', 'back']) {
      if (pad[k] && !this.padPrev[k]) {
        this.lastDevice = 'gamepad';
        if (['fire', 'bank', 'pause'].includes(k)) { this.pressed[k] = true; this.emit('press', k, 'gamepad'); }
        if (['left', 'right', 'up', 'down'].includes(k)) { this.pressed[k] = true; this.emit('menu', k, 'gamepad'); }
        if (k === 'ok' || k === 'back') this.emit('menu', k, 'gamepad');
        if (k === 'pause') this.emit('menu', 'pause', 'gamepad');
      }
    }
    this.padPrev = pad;

    // touch
    const t = this.touchState;
    if (this.touchActive) {
      if (Math.abs(t.x) > 0.12) ax = t.x;
      if (Math.abs(t.y) > 0.12) ay = t.y;
      if (t.x < -0.35) act.left = true;
      if (t.x > 0.35) act.right = true;
      if (t.y < -0.35) act.up = true;
      if (t.y > 0.35) act.down = true;
      if (t.fire) act.fire = true;
      if (t.bank) act.bank = true;
    }
    if (!ax) ax = (act.right ? 1 : 0) - (act.left ? 1 : 0);
    if (!ay) ay = (act.down ? 1 : 0) - (act.up ? 1 : 0);
    this.analog = { x: ax, y: ay };
    this.actions = act;
  }

  consume(action) {
    const p = !!this.pressed[action];
    this.pressed[action] = false;
    return p;
  }

  endFrame() { this.pressed = {}; }

  // ---- touch controls ----------------------------------------------------

  setupTouch(root, onPause) {
    this.touchRoot = root;
    const stick = root.querySelector('.stick');
    const knob = root.querySelector('.stick-knob');
    const fire = root.querySelector('.btn-fire');
    const bank = root.querySelector('.btn-bank');
    const pause = root.querySelector('.btn-pause');
    let stickId = null, cx = 0, cy = 0;
    const radius = () => stick.getBoundingClientRect().width * 0.42;

    const zone = root.querySelector('.stick-zone');
    zone.addEventListener('pointerdown', (e) => {
      if (stickId !== null) return;
      e.preventDefault();
      stickId = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      const r = zone.getBoundingClientRect();
      cx = e.clientX; cy = e.clientY;
      stick.style.left = (cx - r.left) + 'px';
      stick.style.top = (cy - r.top) + 'px';
      stick.classList.add('active');
      this.touchActive = true;
      this.lastDevice = 'touch';
    });
    const move = (e) => {
      if (e.pointerId !== stickId) return;
      const rr = radius();
      let dx = (e.clientX - cx) / rr, dy = (e.clientY - cy) / rr;
      const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      this.touchState.x = dx;
      this.touchState.y = dy;
      knob.style.transform = `translate(${dx * rr}px, ${dy * rr}px)`;
    };
    const end = (e) => {
      if (e.pointerId !== stickId) return;
      stickId = null;
      this.touchState.x = 0; this.touchState.y = 0;
      knob.style.transform = '';
      stick.classList.remove('active');
    };
    zone.addEventListener('pointermove', move);
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);

    const hold = (el, key) => {
      const on = (e) => {
        e.preventDefault();
        this.touchActive = true;
        this.lastDevice = 'touch';
        this.touchState[key] = true;
        el.classList.add('down');
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        this.pressed[key] = true;
        this.emit('press', key, 'touch');
      };
      const off = () => { this.touchState[key] = false; el.classList.remove('down'); };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('lostpointercapture', off);
    };
    hold(fire, 'fire');
    hold(bank, 'bank');
    pause.addEventListener('click', (e) => { e.preventDefault(); onPause(); });
    window.addEventListener('touchstart', () => { this.touchActive = true; this.lastDevice = 'touch'; this.emit('device', 'touch'); }, { passive: true, once: true });
  }
}
