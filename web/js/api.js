// Server API with graceful fallback to localStorage when offline.

const LOCAL = 'radium.localscores.v1';

async function req(method, url, body) {
  const opt = { method, headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  opt.signal = ctl.signal;
  try {
    const r = await fetch(url, opt);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status });
    return j;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  online: true,

  async config() {
    try { return await req('GET', '/api/config'); } catch (e) { this.online = false; return {}; }
  },

  async scores() {
    try {
      const j = await req('GET', '/api/scores?difficulty=all');
      this.online = true;
      return j.tables || {};
    } catch (e) {
      this.online = false;
      return localTables();
    }
  },

  async session(difficulty, level) {
    try { return (await req('POST', '/api/session', { difficulty, level })).token || ''; } catch (e) { return ''; }
  },

  // Every finished round is posted (name may be empty). Returns
  // {stored, rank, entries}.
  async submit(entry) {
    try {
      const j = await req('POST', '/api/scores', entry);
      this.online = true;
      return j;
    } catch (e) {
      if (e.status) return { stored: false, rank: 0, error: e.message };
      this.online = false;
      return localSubmit(entry);
    }
  },
};

function localTables() {
  try { return JSON.parse(localStorage.getItem(LOCAL)) || {}; } catch (e) { return {}; }
}

function localSubmit(e) {
  const t = localTables();
  const list = t[e.difficulty] || [];
  if (!e.name) return { stored: false, rank: 0, local: true };
  list.push({ name: e.name, score: e.score, level: e.level, difficulty: e.difficulty, date: new Date().toISOString() });
  list.sort((a, b) => b.score - a.score);
  t[e.difficulty] = list.slice(0, 10);
  const rank = t[e.difficulty].findIndex((x) => x.name === e.name && x.score === e.score) + 1;
  try { localStorage.setItem(LOCAL, JSON.stringify(t)); } catch (err) { /* ignore */ }
  return { stored: rank > 0, rank, local: true };
}

// Rank the score would get (1-based) in a table, 0 if none.
export function qualifies(table, score, size = 10) {
  if (!(score > 0)) return 0;
  const l = table || [];
  for (let i = 0; i < l.length; i++) if (score > l[i].score) return i + 1;
  return l.length < size ? l.length + 1 : 0;
}
