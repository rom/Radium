// Player settings, kept in localStorage.

import { N_, t } from './i18n.js';

const KEY = 'radium.settings.v1';

export const ACTIONS = [
  { id: 'left', label: N_('Fly left / brake') },
  { id: 'right', label: N_('Fly right / brake') },
  { id: 'up', label: N_('Climb (up)') },
  { id: 'down', label: N_('Dive (down)') },
  { id: 'fire', label: N_('Fire') },
  { id: 'bank', label: N_('Bank (roll on edge)') },
  { id: 'pause', label: N_('Pause / menu') },
  { id: 'mute', label: N_('Mute') },
];

export const DEFAULT_KEYS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  fire: ['Space', 'KeyZ'],
  bank: ['KeyX', 'ShiftLeft'],
  pause: ['Escape', 'KeyP'],
  mute: ['KeyM', ''],
};

export const COLOR_PRESETS = {
  radium: { label: N_('Radium'), ship: '#e8eef8', shipAccent: '#39ffb0', laser: '#7dffcf', hud: '#7dffcf', ui: '#39ffb0' },
  cobalt: { label: N_('Cobalt'), ship: '#dfe7ff', shipAccent: '#3f8cff', laser: '#8fc3ff', hud: '#9cc8ff', ui: '#4d9bff' },
  solar: { label: N_('Solar'), ship: '#fff4e0', shipAccent: '#ffb02e', laser: '#ffd36b', hud: '#ffd36b', ui: '#ffb02e' },
  magenta: { label: N_('Magenta'), ship: '#f6e8ff', shipAccent: '#ff3fd2', laser: '#ff9cf0', hud: '#ff9cf0', ui: '#ff4fd8' },
  ice: { label: N_('Ice'), ship: '#ffffff', shipAccent: '#7ef3ff', laser: '#c8fbff', hud: '#c8fbff', ui: '#7ef3ff' },
  contrast: { label: N_('High contrast'), ship: '#ffffff', shipAccent: '#ffe600', laser: '#ffffff', hud: '#ffffff', ui: '#ffe600' },
};

export const DEFAULTS = {
  version: 1,
  keys: DEFAULT_KEYS,
  colors: { ...COLOR_PRESETS.radium, preset: 'radium' },
  quality: 'auto',        // low | medium | high | ultra | auto
  shake: true,
  flashes: true,
  showFps: false,
  particles: 1,           // 0.25 .. 1.5
  masterVolume: 0.8,
  musicVolume: 0.55,
  sfxVolume: 0.8,
  autofire: false,
  touch: 'auto',          // auto | on | off
  touchSize: 1,
  leftHanded: false,
  gamepadDeadzone: 0.3,
  difficulty: '',         // '' = server default
  name: '',
  lang: '',               // en | sv | '' = as the browser
  unlocked: 1,            // highest level unlocked per difficulty (see unlockedFor)
  unlockedBy: {},
  colorblind: false,
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

export function loadSettings() {
  let s = clone(DEFAULTS);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      s = { ...s, ...saved, keys: { ...clone(DEFAULT_KEYS), ...(saved.keys || {}) }, colors: { ...s.colors, ...(saved.colors || {}) } };
    }
  } catch (e) { /* private mode or corrupt: defaults */ }
  return s;
}

export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
}

export function resetSettings(s) {
  const keep = { name: s.name, unlockedBy: s.unlockedBy, difficulty: s.difficulty, lang: s.lang };
  return { ...clone(DEFAULTS), ...keep };
}

export function keyLabel(code) {
  if (!code) return '—';
  const map = {
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: t('Space'), Escape: 'Esc',
    ShiftLeft: t('L-Shift'), ShiftRight: t('R-Shift'), ControlLeft: t('L-Ctrl'), ControlRight: t('R-Ctrl'),
    AltLeft: t('L-Alt'), AltRight: t('R-Alt'), Enter: 'Enter', Tab: 'Tab', Backspace: '⌫',
  };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}
