// Made — leaderboard API, short links and a private player counter. Everything else is static assets.
import { DurableObject } from 'cloudflare:workers';
const DISCORD = 'https://discord.gg/mtnXyDs4P';
const COFFEE = 'https://buymeacoffee.com/madelife';
const STATS_HASH = '9466a7380a04757e2571e532b15d2329e3b3faa3b3381825d9c3fca0d812d244'; // sha256 of the private stats key
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clean = (v, n) => String(v ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const num = (v, lo, hi, d = Math.max(lo, 0)) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/discord' || url.pathname === '/discord/') return Response.redirect(DISCORD, 302);
    if (url.pathname === '/coffee' || url.pathname === '/coffee/') return Response.redirect(COFFEE, 302);
    if (url.pathname === '/api/hb' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch { return J({ ok: false }, 400); }
      const sid = String(b && b.sid || '');
      if (!/^[a-z0-9]{8,32}$/.test(sid)) return J({ ok: false }, 400);
      const ip = req.headers.get('cf-connecting-ip') || '';
      const iph = ip ? (await sha(SALT + ip)).slice(0, 16) : 'noip-' + sid;
      await counter(env).fetch('https://do/hb', { method: 'POST', body: JSON.stringify({ sid, iph }) });
      return J({ ok: true });
    }
    if (url.pathname === '/api/stats') {
      if (!(await okKey(url.searchParams.get('key')))) return J({ error: 'not found' }, 404);
      return counter(env).fetch('https://do/stats');
    }
    if (url.pathname === '/stats' || url.pathname === '/stats/') {
      if (!(await okKey(url.searchParams.get('key')))) return new Response('Not found', { status: 404 });
      return new Response(STATS_PAGE, { headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }
    if (url.pathname === '/api/weekly') {
      const nowWk = Math.floor((Date.now() / 86400000 + 3) / 7);
      if (req.method === 'GET') { const wk = num(url.searchParams.get('w'), 0, 99999, nowWk); return J((await env.SCORES.get('wk:' + wk, 'json')) || []); }
      if (req.method !== 'POST') return J({ error: 'method' }, 405);
      const ip = req.headers.get('cf-connecting-ip') || 'x';
      if (await env.SCORES.get('rl:' + ip)) return J({ error: 'slow down' }, 429);
      await env.SCORES.put('rl:' + ip, '1', { expirationTtl: 60 });
      let b; try { b = await req.json(); } catch { return J({ error: 'bad json' }, 400); }
      const wk = num(b.w, 0, 99999, -1); if (wk !== nowWk && wk !== nowWk - 1) return J({ error: 'wrong week' }, 400);
      const e = { name: clean(b.name, 40) || 'Anonymous', lg: num(b.lg, -1000, 20000), nw: num(b.nw, -1e13, 1e15), age: num(b.age, 16, 110), end: clean(b.end, 40), at: Date.now() };
      const list = (await env.SCORES.get('wk:' + wk, 'json')) || [];
      list.push(e); list.sort((a, c) => c.lg - a.lg);
      await env.SCORES.put('wk:' + wk, JSON.stringify(list.slice(0, 100)), { expirationTtl: 60 * 86400 });
      return J({ ok: true, rank: list.indexOf(e) + 1 });
    }
    if (url.pathname !== '/api/scores') return env.ASSETS.fetch(req);
    if (req.method === 'GET') return J((await env.SCORES.get('top', 'json')) || []);
    if (req.method !== 'POST') return J({ error: 'method' }, 405);
    const ip = req.headers.get('cf-connecting-ip') || 'x';
    if (await env.SCORES.get('rl:' + ip)) return J({ error: 'slow down' }, 429);
    await env.SCORES.put('rl:' + ip, '1', { expirationTtl: 60 });
    let b; try { b = await req.json(); } catch { return J({ error: 'bad json' }, 400); }
    const e = { name: clean(b.name, 40) || 'Anonymous', lg: num(b.lg, -1000, 20000), nw: num(b.nw, -1e13, 1e15), age: num(b.age, 16, 110),
      end: clean(b.end, 40), city: clean(b.city, 40), gen: num(b.gen, 1, 20), gold: b.gold === true, at: Date.now() };
    const top = (await env.SCORES.get('top', 'json')) || [];
    top.push(e); top.sort((a, c) => c.lg - a.lg);
    await env.SCORES.put('top', JSON.stringify(top.slice(0, 100)));
    return J({ ok: true, rank: top.indexOf(e) + 1 });
  }
};

const SALT = '8df8f7ca46a56be8a97389d3'; // IPs are never stored, only salted hashes
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(x => x.toString(16).padStart(2, '0')).join('');
const counter = env => env.COUNTER.get(env.COUNTER.idFromName('global'));
async function okKey(k) {
  if (!k) return false;
  return (await sha(k)) === STATS_HASH;
}
const dayOf = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });

// One global counter. A "person" is every browser ID and network address that have been seen together:
// the same browser on wifi and cellular counts once, and a phone and laptop on the same home network count once.
function groups(pairs) {
  const p = new Map(), f = x => { while (p.get(x) !== x) { p.set(x, p.get(p.get(x))); x = p.get(x); } return x; };
  const add = x => { if (!p.has(x)) p.set(x, x); };
  for (const r of pairs) { const a = 's:' + r.sid, b = 'i:' + r.iph; add(a); add(b); const ra = f(a), rb = f(b); if (ra !== rb) p.set(ra, rb); }
  const days = new Map(); for (const r of pairs) { const k = f('s:' + r.sid); if (!days.has(k)) days.set(k, new Set()); days.get(k).add(r.day); }
  return days;
}
function people(pairs) {
  const p = new Map(), f = x => { while (p.get(x) !== x) { p.set(x, p.get(p.get(x))); x = p.get(x); } return x; };
  const add = x => { if (!p.has(x)) p.set(x, x); };
  for (const r of pairs) { const a = 's:' + r.sid, b = 'i:' + r.iph; add(a); add(b); const ra = f(a), rb = f(b); if (ra !== rb) p.set(ra, rb); }
  const roots = new Set(); for (const r of pairs) roots.add(f('s:' + r.sid)); return roots.size;
}
export class Counter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('DROP TABLE IF EXISTS live');
    this.sql.exec('DROP TABLE IF EXISTS seen');
    this.sql.exec('CREATE TABLE IF NOT EXISTS live2(sid TEXT, iph TEXT, t INTEGER, PRIMARY KEY(sid, iph))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS seen2(day TEXT, sid TEXT, iph TEXT, PRIMARY KEY(day, sid, iph))');
  }
  async fetch(req) {
    const now = Date.now(), u = new URL(req.url);
    if (u.pathname === '/hb') {
      const { sid, iph } = JSON.parse(await req.text());
      this.sql.exec('INSERT INTO live2(sid, iph, t) VALUES(?, ?, ?) ON CONFLICT(sid, iph) DO UPDATE SET t = excluded.t', sid, iph, now);
      this.sql.exec('INSERT OR IGNORE INTO seen2(day, sid, iph) VALUES(?, ?, ?)', dayOf(now), sid, iph);
      return new Response('ok');
    }
    this.sql.exec('DELETE FROM live2 WHERE t < ?', now - 3600000);
    const all = this.sql.exec('SELECT day, sid, iph FROM seen2').toArray();
    const live = people(this.sql.exec('SELECT sid, iph FROM live2 WHERE t > ?', now - 180000).toArray());
    const hour = people(this.sql.exec('SELECT sid, iph FROM live2').toArray());
    const byDay = new Map(); for (const r of all) { if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day).push(r); }
    const days = [...byDay.keys()].sort().reverse().slice(0, 30).map(day => ({ day, n: people(byDay.get(day)) }));
    const today = (days.find(d => d.day === dayOf(now)) || { n: 0 }).n;
    const g = groups(all), td = dayOf(now);
    let back = 0, backToday = 0; for (const ds of g.values()) { if (ds.size >= 2) back++; if (ds.has(td) && ds.size >= 2) backToday++; }
    return J({ live, hour, today, total: people(all), back, backToday, days, at: now });
  }
}

const STATS_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Made — players</title>
<style>body{margin:0;background:#0a0b0d;color:#ece3cf;font:15px/1.4 -apple-system,system-ui,sans-serif;padding:28px 18px}main{max-width:520px;margin:0 auto}
h1{font:700 26px Georgia,serif;margin:0 0 4px}.m{color:#8f877a;font-size:12.5px}.big{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin:20px 0}
.c{background:#14161a;border:1px solid #2a2c31;border-radius:10px;padding:14px}.c b{display:block;font:700 34px Georgia,serif;color:#d7b57a}.c span{font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#8f877a}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#5fbf73;margin-right:6px;animation:p 2s infinite}@keyframes p{50%{opacity:.35}}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:7px 0;border-bottom:1px solid #22242a}td:last-child{text-align:right;color:#d7b57a}</style></head>
<body><main><h1>Made · players</h1><div class="m">Private. Updates every 20 seconds. Unique people: the same person on several devices or networks counts once.</div>
<div class="big"><div class="c"><span><i class="dot"></i>Playing now</span><b id="live">–</b></div><div class="c"><span>Last hour</span><b id="hour">–</b></div><div class="c"><span>Today</span><b id="today">–</b></div><div class="c"><span>All time</span><b id="total">–</b></div><div class="c"><span>Came back</span><b id="back">–</b></div><div class="c"><span>Came back today</span><b id="backToday">–</b></div></div><div class="m" style="margin:-10px 0 16px">"Came back" = people who played on 2 or more different days.</div>
<div class="m" style="margin-bottom:6px">Players per day (Chicago time)</div><table id="days"></table><div class="m" id="at" style="margin-top:12px"></div></main>
<script>const k=new URLSearchParams(location.search).get('key');async function go(){try{const r=await fetch('/api/stats?key='+encodeURIComponent(k),{cache:'no-store'});const d=await r.json();
for(const x of ['live','hour','today','total','back','backToday'])document.getElementById(x).textContent=d[x];
document.getElementById('days').innerHTML=d.days.map(x=>'<tr><td>'+x.day+'</td><td>'+x.n+'</td></tr>').join('')||'<tr><td>No players yet</td><td></td></tr>';
document.getElementById('at').textContent='Updated '+new Date(d.at).toLocaleTimeString();}catch(e){document.getElementById('at').textContent='Could not load. Retrying…';}}go();setInterval(go,20000);</script></body></html>`;
