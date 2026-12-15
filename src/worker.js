// Made — world leaderboard API. Everything else is served from static assets.
const DISCORD = 'https://discord.gg/mtnXyDs4P';
const COFFEE = 'https://buymeacoffee.com/madelife';
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clean = (v, n) => String(v ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, n);
const num = (v, lo, hi, d = Math.max(lo, 0)) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/discord' || url.pathname === '/discord/') return Response.redirect(DISCORD, 302);
    if (url.pathname === '/coffee' || url.pathname === '/coffee/') return Response.redirect(COFFEE, 302);
    if (url.pathname !== '/api/scores') return env.ASSETS.fetch(req);
    if (req.method === 'GET') return J((await env.SCORES.get('top', 'json')) || []);
    if (req.method !== 'POST') return J({ error: 'method' }, 405);
    const ip = req.headers.get('cf-connecting-ip') || 'x';
    if (await env.SCORES.get('rl:' + ip)) return J({ error: 'slow down' }, 429);
    await env.SCORES.put('rl:' + ip, '1', { expirationTtl: 60 });
    let b; try { b = await req.json(); } catch { return J({ error: 'bad json' }, 400); }
    const e = { name: clean(b.name, 40) || 'Anonymous', lg: num(b.lg, -1000, 20000), nw: num(b.nw, -1e13, 1e15), age: num(b.age, 16, 110),
      end: clean(b.end, 40), city: clean(b.city, 40), gen: num(b.gen, 1, 20), at: Date.now() };
    const top = (await env.SCORES.get('top', 'json')) || [];
    top.push(e); top.sort((a, c) => c.lg - a.lg);
    await env.SCORES.put('top', JSON.stringify(top.slice(0, 100)));
    return J({ ok: true, rank: top.indexOf(e) + 1 });
  }
};
