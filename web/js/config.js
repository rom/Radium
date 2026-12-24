// Shared constants and the difficulty table.

import { N_ } from './i18n.js';

export const T = 24;            // tile size in world units
export const ROWS = 17;         // hull rows
export const HULL_Y0 = 96;      // y of the first hull row
export const HULL_Y1 = HULL_Y0 + ROWS * T; // 504
export const VIEW_H = 600;      // logical view height
export const MIN_VIEW_W = 900;  // narrowest logical view
export const MAX_VIEW_W = 1600; // widest logical view
export const CHUNK_COLS = 16;   // hull columns per pre-rendered chunk
export const PLAYER_Y_MIN = HULL_Y0 + 14;
export const PLAYER_Y_MAX = HULL_Y1 - 14;
export const STEP = 1 / 120;    // fixed simulation step

// Difficulty table. scoreMult must match the server's ScoreMultiplier.
export const DIFFICULTIES = [
  { id: 'supereasy', label: N_('Super Easy'), blurb: N_('Sightseeing tour. Enemies barely fight back.'),
    lives: 7, enemySpeed: 0.65, enemyFire: 0.0, turretFire: 0.35, mineRate: 0.35, mineSpeed: 0.7,
    waveInterval: 1.8, waveSize: 0.6, gapMin: 4, narrow: 0, timeMult: 1.6, scoreMult: 0.25,
    invuln: 4, hitScale: 0.75, bulletSpeed: 0.7, bonusSpeed: 0.55 },
  { id: 'easy', label: N_('Easy'), blurb: N_('Relaxed. Plenty of ships and wide gaps.'),
    lives: 5, enemySpeed: 0.8, enemyFire: 0.35, turretFire: 0.6, mineRate: 0.6, mineSpeed: 0.85,
    waveInterval: 1.35, waveSize: 0.8, gapMin: 3, narrow: 0, timeMult: 1.3, scoreMult: 0.5,
    invuln: 3, hitScale: 0.85, bulletSpeed: 0.85, bonusSpeed: 0.75 },
  { id: 'normal', label: N_('Normal'), blurb: N_('The intended experience.'),
    lives: 3, enemySpeed: 1, enemyFire: 1, turretFire: 1, mineRate: 1, mineSpeed: 1,
    waveInterval: 1, waveSize: 1, gapMin: 3, narrow: 0.12, timeMult: 1, scoreMult: 1,
    invuln: 2.5, hitScale: 1, bulletSpeed: 1, bonusSpeed: 1 },
  { id: 'hard', label: N_('Hard'), blurb: N_('Faster fighters, angrier turrets, tighter gaps.'),
    lives: 3, enemySpeed: 1.15, enemyFire: 1.4, turretFire: 1.3, mineRate: 1.35, mineSpeed: 1.1,
    waveInterval: 0.8, waveSize: 1.15, gapMin: 2, narrow: 0.25, timeMult: 0.9, scoreMult: 1.5,
    invuln: 2, hitScale: 1, bulletSpeed: 1.12, bonusSpeed: 1.2 },
  { id: 'superhard', label: N_('Super Hard'), blurb: N_('For veterans of the hull run.'),
    lives: 2, enemySpeed: 1.3, enemyFire: 1.9, turretFire: 1.6, mineRate: 1.7, mineSpeed: 1.2,
    waveInterval: 0.65, waveSize: 1.3, gapMin: 2, narrow: 0.4, timeMult: 0.8, scoreMult: 2,
    invuln: 1.8, hitScale: 1, bulletSpeed: 1.25, bonusSpeed: 1.4 },
  { id: 'insane', label: N_('Insane'), blurb: N_('One ship. No mercy. Good luck.'),
    lives: 1, enemySpeed: 1.5, enemyFire: 2.6, turretFire: 2, mineRate: 2.2, mineSpeed: 1.35,
    waveInterval: 0.5, waveSize: 1.5, gapMin: 2, narrow: 0.55, timeMult: 0.7, scoreMult: 3,
    invuln: 1.5, hitScale: 1.05, bulletSpeed: 1.4, bonusSpeed: 1.7 },
];

export function difficulty(id) {
  return DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES[2];
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const TAU = Math.PI * 2;
