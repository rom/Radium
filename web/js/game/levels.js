// The twelve dreadnoughts. Each hull is generated from its seed, so the
// level data stays tiny while every ship looks and plays differently.
//
// Palette keys:
//   deck/deck2  base plate colours      trim   panel seams & edges
//   wall/wallTop tall structures        glow   emissive accents (radium)
//   accent      warning stripes, lights space  background gradient
//   nebula      two nebula colours      planet planet tint (or null)

import { N_ } from '../i18n.js';

export const LEVELS = [
  {
    name: N_('POLONIUM'), cls: N_('Frigate'), seed: 8101, length: 300,
    palette: { deck: '#2a3441', deck2: '#232c37', trim: '#53647a', wall: '#3a4758', wallTop: '#5c6f86', glow: '#39ffb0', accent: '#ffcc33', space: ['#04060f', '#0b1030'], nebula: ['#1b4b8a', '#3a1d6e'], planet: '#3d7bd9' },
    waves: ['dart'], waveEvery: 7.5, mines: 2, turrets: 2, targets: 22, cores: 4, time: 80, walls: 0.55, music: 0,
  },
  {
    name: N_('THORIUM'), cls: N_('Destroyer'), seed: 9203, length: 340,
    palette: { deck: '#30313a', deck2: '#26272f', trim: '#6a6b7c', wall: '#454656', wallTop: '#6e7088', glow: '#5cf2ff', accent: '#ff8a3d', space: ['#05040c', '#170c26'], nebula: ['#5a2a7a', '#1d5c7a'], planet: null },
    waves: ['dart', 'saucer'], waveEvery: 7, mines: 3, turrets: 3, targets: 24, cores: 4, time: 85, walls: 0.65, music: 1,
  },
  {
    name: N_('ACTINIUM'), cls: N_('Cruiser'), seed: 31337, length: 380,
    palette: { deck: '#24352f', deck2: '#1d2b26', trim: '#4f7365', wall: '#33493f', wallTop: '#56786a', glow: '#a6ff3d', accent: '#ffe14d', space: ['#020806', '#0a1c18'], nebula: ['#1f6b4f', '#6b5a1f'], planet: '#7bbf5a' },
    waves: ['dart', 'scythe'], waveEvery: 6.6, mines: 4, turrets: 4, targets: 26, cores: 5, time: 90, walls: 0.75, music: 2,
  },
  {
    name: N_('URANIUM'), cls: N_('Battlecruiser'), seed: 4242, length: 420,
    palette: { deck: '#3a3328', deck2: '#2f2920', trim: '#7d6d52', wall: '#4d4433', wallTop: '#7a6a4f', glow: '#7dff5a', accent: '#ff5a3d', space: ['#0a0603', '#1e1208'], nebula: ['#7a4a1d', '#7a1d3a'], planet: '#d9853d' },
    waves: ['dart', 'saucer', 'scythe'], waveEvery: 6.2, mines: 5, turrets: 5, targets: 28, cores: 5, time: 95, walls: 0.85, music: 3,
  },
  {
    name: N_('NEPTUNIUM'), cls: N_('Carrier'), seed: 7777, length: 460,
    palette: { deck: '#1f2f45', deck2: '#192739', trim: '#41608a', wall: '#2b405d', wallTop: '#4a6c99', glow: '#3dd8ff', accent: '#ff3d8a', space: ['#01040c', '#061533'], nebula: ['#1d3a8a', '#1d7a7a'], planet: '#3d9cd9' },
    waves: ['saucer', 'scythe', 'warden'], waveEvery: 6, mines: 6, turrets: 6, targets: 30, cores: 6, time: 100, walls: 0.9, music: 4,
  },
  {
    name: N_('PLUTONIUM'), cls: N_('Dreadnought'), seed: 2391, length: 500,
    palette: { deck: '#3b2633', deck2: '#301f2a', trim: '#7a4f66', wall: '#4d3141', wallTop: '#7a5068', glow: '#ff5ad1', accent: '#5affd1', space: ['#0a0207', '#22081a'], nebula: ['#7a1d5a', '#2a1d7a'], planet: null },
    waves: ['dart', 'scythe', 'warden'], waveEvery: 5.7, mines: 7, turrets: 7, targets: 32, cores: 6, time: 105, walls: 1, music: 5,
  },
  {
    name: N_('AMERICIUM'), cls: N_('Dreadnought'), seed: 1776, length: 530,
    palette: { deck: '#2c2c2c', deck2: '#232323', trim: '#6b6b6b', wall: '#3d3d3d', wallTop: '#676767', glow: '#ffd23d', accent: '#3db2ff', space: ['#050505', '#141414'], nebula: ['#6b5a1d', '#3a3a3a'], planet: '#c9c9c9' },
    waves: ['saucer', 'scythe', 'warden'], waveEvery: 5.4, mines: 8, turrets: 8, targets: 34, cores: 7, time: 110, walls: 1.05, music: 6,
  },
  {
    name: N_('CURIUM'), cls: N_('Dreadnought'), seed: 1867, length: 560,
    palette: { deck: '#213a3d', deck2: '#1a3033', trim: '#47797d', wall: '#2c4d50', wallTop: '#4f8286', glow: '#3dffe8', accent: '#ff6a3d', space: ['#010808', '#05211f'], nebula: ['#1d7a6b', '#1d3a7a'], planet: '#3dd9b8' },
    waves: ['dart', 'saucer', 'scythe', 'warden'], waveEvery: 5.2, mines: 9, turrets: 9, targets: 36, cores: 7, time: 115, walls: 1.1, music: 7,
  },
  {
    name: N_('BERKELIUM'), cls: N_('Super Dreadnought'), seed: 1949, length: 600,
    palette: { deck: '#33263f', deck2: '#2a1f34', trim: '#6c5287', wall: '#45345a', wallTop: '#6f5590', glow: '#b45aff', accent: '#5aff8a', space: ['#06020c', '#170a2e'], nebula: ['#4a1d8a', '#8a1d6b'], planet: '#8a5ad9' },
    waves: ['saucer', 'scythe', 'warden'], waveEvery: 5, mines: 10, turrets: 10, targets: 38, cores: 8, time: 120, walls: 1.15, music: 8,
  },
  {
    name: N_('CALIFORNIUM'), cls: N_('Super Dreadnought'), seed: 1950, length: 640,
    palette: { deck: '#3d3021', deck2: '#33281b', trim: '#86694a', wall: '#56432e', wallTop: '#8a6d4b', glow: '#ff9d3d', accent: '#3dffb0', space: ['#0a0502', '#2a1405'], nebula: ['#8a4a1d', '#8a1d1d'], planet: '#ff9d5a' },
    waves: ['dart', 'scythe', 'warden'], waveEvery: 4.8, mines: 11, turrets: 11, targets: 40, cores: 8, time: 125, walls: 1.2, music: 9,
  },
  {
    name: N_('EINSTEINIUM'), cls: N_('Fortress'), seed: 1952, length: 680,
    palette: { deck: '#262f3d', deck2: '#1f2733', trim: '#56698a', wall: '#334059', wallTop: '#566b94', glow: '#5a8cff', accent: '#ffe83d', space: ['#02030a', '#0a1029'], nebula: ['#1d2a8a', '#5a1d8a'], planet: '#5a7bff' },
    waves: ['saucer', 'scythe', 'warden', 'dart'], waveEvery: 4.6, mines: 12, turrets: 12, targets: 42, cores: 9, time: 130, walls: 1.25, music: 10,
  },
  {
    name: N_('RADIUM'), cls: N_('Mothership'), seed: 1898, length: 740,
    palette: { deck: '#1d2a26', deck2: '#17221f', trim: '#3f6b5c', wall: '#27403a', wallTop: '#46796a', glow: '#39ffb0', accent: '#ff3d6b', space: ['#010605', '#04201a'], nebula: ['#14805a', '#3a147a'], planet: '#39ffb0' },
    waves: ['dart', 'saucer', 'scythe', 'warden'], waveEvery: 4.3, mines: 14, turrets: 14, targets: 46, cores: 10, time: 140, walls: 1.3, music: 11,
  },
];

// level index (0-based, may exceed 11 when looping) -> definition with
// the loop number applied (every completed tour makes the ships tougher).
export function levelDef(i) {
  const base = LEVELS[i % LEVELS.length];
  const loop = Math.floor(i / LEVELS.length);
  return { ...base, index: i, number: i + 1, loop, seed: base.seed + loop * 1013 };
}
