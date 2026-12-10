// Colour helpers working on "#rrggbb" strings.

const cache = new Map();

export function parse(hex) {
  let c = cache.get(hex);
  if (c) return c;
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  const n = parseInt(h, 16) || 0;
  c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  cache.set(hex, c);
  return c;
}

const hx = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

export function toHex(r, g, b) { return '#' + hx(r) + hx(g) + hx(b); }

// amt > 0 lightens towards white, < 0 darkens towards black
export function shade(hex, amt) {
  const [r, g, b] = parse(hex);
  if (amt >= 0) return toHex(r + (255 - r) * amt, g + (255 - g) * amt, b + (255 - b) * amt);
  const k = 1 + amt;
  return toHex(r * k, g * k, b * k);
}

export function mix(a, b, t) {
  const x = parse(a), y = parse(b);
  return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}

export function rgba(hex, a) {
  const [r, g, b] = parse(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export function valid(hex) { return /^#[0-9a-fA-F]{6}$/.test(hex); }
