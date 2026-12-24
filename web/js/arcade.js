// Integration with the Arcade launcher (github.com/rom/arcadelauncher) and
// other hosts that frame or launch the game.
//
// Inside the launcher the game runs in an <iframe> on its own origin. The
// launcher's bridge script (injected as /__arcade/bridge.js) handles hold-Esc
// to exit, key remapping and round-over detection (it watches our POST to
// /api/scores). Here we only:
//   * detect that we are framed, so the menu can offer "Exit to arcade";
//   * ask the launcher to take over, using the bridge message protocol;
//   * support ?exit=<url> / the server's exit_url for kiosk style launchers
//     that open the game in the same window.

import { t } from './i18n.js';

export const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();

function launcherOrigin() {
  try {
    if (location.ancestorOrigins && location.ancestorOrigins.length) return location.ancestorOrigins[0];
  } catch (e) { /* ignore */ }
  try { if (document.referrer) return new URL(document.referrer).origin; } catch (e) { /* ignore */ }
  return '*';
}

const params = new URLSearchParams(location.search);

function safeExitURL(u) {
  if (!u) return '';
  try {
    const url = new URL(u, location.href);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch (e) { /* ignore */ }
  return '';
}

export const arcade = {
  framed,
  exitURL: safeExitURL(params.get('exit')),
  kiosk: params.has('kiosk') || params.get('mode') === 'arcade',

  setServerExitURL(u) { if (!this.exitURL) this.exitURL = safeExitURL(u); },

  canExit() { return this.framed || !!this.exitURL; },

  exitLabel() { return this.framed ? t('Exit to arcade') : t('Exit'); },

  exit() {
    if (this.framed) {
      // Same message the bridge posts after a long Esc press.
      try { window.parent.postMessage({ source: 'arcade-bridge', type: 'exit', reason: 'menu', game: 'radium' }, launcherOrigin()); } catch (e) { /* ignore */ }
      return;
    }
    if (this.exitURL) location.href = this.exitURL;
  },

  // Ask the launcher to show its own menu (F9 in the bridge).
  menu() {
    if (this.framed) {
      try { window.parent.postMessage({ source: 'arcade-bridge', type: 'menu', game: 'radium' }, launcherOrigin()); } catch (e) { /* ignore */ }
    }
  },
};
