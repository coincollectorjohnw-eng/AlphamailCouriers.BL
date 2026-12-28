const API = 'https://discord.com/api/v10';
const SESSION_HOURS = 12; // Discord roles are re-checked at the next login

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const cookies = req => Object.fromEntries((req.headers.get('cookie') || '').split(';').map(c => c.trim().split('=')).filter(p => p[1]));
const cookie = (name, value, maxAge, url) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;
const sha256 = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const ids = s => (s || '').split(',').map(x => x.trim()).filter(Boolean);

const today = env => new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const monday = d => addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));

const str = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const money = v => { const n = Number(v); if (v === '' || v == null || !Number.isInteger(n) || n < 0 || n > 1e9) throw new Fail(400, 'Enter a whole dollar amount of 0 or more.'); return n; };
const date = v => { const s = String(v); if (!/^\d{4}-\d\d-\d\d$/.test(s) || isNaN(Date.parse(s)) || addDays(s, 0) !== s) throw new Fail(400, 'Enter a valid date.'); return s; };

/* ---------- Discord login ---------- */
async function login(env, url) {
  const state = crypto.randomUUID();
  const to = new URL('https://discord.com/oauth2/authorize');
  to.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: 'code', redirect_uri: url.origin + '/auth/callback', scope: 'identify guilds.members.read', state });
  return new Response(null, { status: 302, headers: { location: to.href, 'set-cookie': cookie('state', state, 600, url) } });
}

async function callback(req, env, url) {
  const back = error => new Response(null, { status: 302, headers: { location: '/?error=' + error } });
  const code = url.searchParams.get('code');
  if (!code || !cookies(req).state || url.searchParams.get('state') !== cookies(req).state) return back('login');
  const tok = await fetch(API + '/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: url.origin + '/auth/callback' }),
  });
  if (!tok.ok) return back('login');
  const { access_token } = await tok.json();
  const res = await fetch(`${API}/users/@me/guilds/${env.DISCORD_GUILD_ID}/member`, { headers: { authorization: 'Bearer ' + access_token, 'user-agent': 'AlphaMail (website, 1.0)' } });
  if (res.status === 404) return back('server');
  if (!res.ok) return back('login');
  const member = await res.json();
  const has = list => ids(list).some(r => member.roles.includes(r));
  const isManager = has(env.MANAGER_ROLE_IDS);
  if (!isManager && !has(env.EMPLOYEE_ROLE_IDS)) return back('role');

  const u = member.user;
  const avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : '';
  const t = today(env);
  // Name is taken from Discord the first time only, so manager edits are kept.
  await env.DB.prepare(`INSERT INTO employees (discord_id,name,avatar,join_date,dues_from) VALUES (?,?,?,?,?)
    ON CONFLICT(discord_id) DO UPDATE SET avatar=excluded.avatar`)
    .bind(u.id, str(member.nick || u.global_name || u.username), avatar, t, monday(t)).run();
  const emp = await env.DB.prepare('SELECT id, active FROM employees WHERE discord_id=?').bind(u.id).first();
  if (!emp.active) return back('inactive');

  const token = crypto.randomUUID() + crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO sessions VALUES (?,?,?,?)').bind(await sha256(token), emp.id, isManager ? 1 : 0, now + SESSION_HOURS * 3600),
  ]);
  const headers = new Headers({ location: '/' });
  headers.append('set-cookie', cookie('session', token, SESSION_HOURS * 3600, url));
  headers.append('set-cookie', cookie('state', '', 0, url));
  return new Response(null, { status: 302, headers });
}

async function currentUser(req, env) {
  const token = cookies(req).session;
  if (!token) return null;
  return env.DB.prepare(`SELECT e.*, s.is_manager FROM sessions s JOIN employees e ON e.id=s.employee_id
    WHERE s.token_hash=? AND s.expires_at>? AND e.active=1`).bind(await sha256(token), Math.floor(Date.now() / 1000)).first();
}

/* ---------- Data ---------- */
async function allData(env, me) {
  const q = sql => env.DB.prepare(sql).all().then(r => r.results);
  const [employees, shifts, vans, payments, settingRows, locked] = await Promise.all([
    q('SELECT id,name,avatar,team,title,fleet_manager,join_date,dues_from,active FROM employees ORDER BY name COLLATE NOCASE'),
    q('SELECT * FROM shifts ORDER BY date DESC, id DESC'),
    q('SELECT * FROM vans ORDER BY team, model, plate'),
    q('SELECT * FROM payments'),
    q('SELECT * FROM settings'),
    q('SELECT * FROM locked_dues'),
  ]);
  const settings = Object.fromEntries(settingRows.map(r => [r.key, r.value]));
  const thisWeek = monday(today(env));
  const paid = new Map(payments.map(p => [p.employee_id + '|' + p.week, p]));
  const oldPrice = new Map(locked.map(l => [l.employee_id + '|' + l.week, l.amount]));
  const dues = [];
  for (const e of employees) {
    for (let w = e.dues_from; w <= thisWeek; w = addDays(w, 7)) {
      const p = paid.get(e.id + '|' + w);
      if (!e.active && !p) continue; // removed staff stop building up dues
      dues.push({ employee_id: e.id, week: w, amount: p ? p.amount : oldPrice.get(e.id + '|' + w) ?? Number(settings.weekly_payment), status: p ? p.status : 'owing' });
    }
  }
  return { me: { id: me.id, manager: !!me.is_manager }, today: today(env), thisWeek, employees, shifts, vans, dues, settings };
}

/* ---------- Changes ---------- */
const needManager = me => { if (!me.is_manager) throw new Fail(403, 'Managers only.'); };
const one = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).first()) || (() => { throw new Fail(404, 'Not found.'); })();
const run = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).run();

async function saveShift(env, me, b, id) {
  let owner = me.id;
  if (id) {
    owner = (await one(env, 'SELECT employee_id FROM shifts WHERE id=?', id)).employee_id;
    if (owner !== me.id) needManager(me);
  } else if (b.employee_id && Number(b.employee_id) !== me.id) {
    needManager(me);
    owner = (await one(env, 'SELECT id FROM employees WHERE id=?', Number(b.employee_id))).id;
  }
  const d = date(b.date);
  if (d > today(env)) throw new Fail(400, 'The date cannot be in the future.');
  const v = [d, money(b.earnings), str(b.plate, 20), str(b.notes, 500)];
  if (id) await run(env, 'UPDATE shifts SET date=?,earnings=?,plate=?,notes=? WHERE id=?', ...v, id);
  else await run(env, 'INSERT INTO shifts (date,earnings,plate,notes,employee_id) VALUES (?,?,?,?,?)', ...v, owner);
}

async function route(env, me, method, path, b) {
  const [, , thing, rawId, action] = path.split('/');
  const id = Number(rawId) || 0;

  if (thing === 'shifts') {
    if (method === 'DELETE') {
      const s = await one(env, 'SELECT employee_id FROM shifts WHERE id=?', id);
      if (s.employee_id !== me.id) needManager(me);
      return run(env, 'DELETE FROM shifts WHERE id=?', id);
    }
    if (method === 'POST') return saveShift(env, me, b, id);
  }

  if (thing === 'vans') {
    if (method === 'POST' && action === 'take') {
      const r = await run(env, 'UPDATE vans SET current_id=? WHERE id=? AND current_id IS NULL', me.id, id);
      if (!r.meta.changes) throw new Fail(409, 'That van is already in use.');
      return;
    }
    if (method === 'POST' && action === 'return') {
      const van = await one(env, 'SELECT current_id FROM vans WHERE id=?', id);
      if (!van.current_id) throw new Fail(409, 'That van is not checked out.');
      if (van.current_id !== me.id) needManager(me);
      return run(env, 'UPDATE vans SET last_id=current_id, current_id=NULL WHERE id=?', id);
    }
    needManager(me);
    if (method === 'DELETE') return run(env, 'DELETE FROM vans WHERE id=?', id);
    if (method === 'POST') {
      const plate = str(b.plate, 20).toUpperCase();
      if (!plate) throw new Fail(400, 'Enter a license plate.');
      const v = [plate, str(b.team, 30), str(b.model, 60), b.fu ? 1 : 0, b.radio ? 1 : 0];
      const clash = await env.DB.prepare('SELECT id FROM vans WHERE plate=? AND id<>?').bind(plate, id).first();
      if (clash) throw new Fail(409, 'A van with that plate already exists.');
      return id ? run(env, 'UPDATE vans SET plate=?,team=?,model=?,fu=?,radio=? WHERE id=?', ...v, id)
        : run(env, 'INSERT INTO vans (plate,team,model,fu,radio) VALUES (?,?,?,?,?)', ...v);
    }
  }

  if (thing === 'employees' && method === 'POST') {
    needManager(me);
    const e = await one(env, 'SELECT * FROM employees WHERE id=?', id);
    const name = str(b.name);
    if (!name) throw new Fail(400, 'Enter a name.');
    const active = b.active ? 1 : 0;
    if (!active && id === me.id) throw new Fail(400, 'You cannot deactivate yourself.');
    // Someone brought back starts owing from this week, not for the time they were away.
    const duesFrom = active && !e.active ? monday(today(env)) : e.dues_from;
    await run(env, 'UPDATE employees SET name=?,team=?,title=?,fleet_manager=?,join_date=?,active=?,dues_from=? WHERE id=?',
      name, str(b.team, 30), str(b.title, 60), str(b.fleet_manager), date(b.join_date), active, duesFrom, id);
    if (!active) await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE employee_id=?').bind(id),
      env.DB.prepare('UPDATE vans SET last_id=current_id, current_id=NULL WHERE current_id=?').bind(id),
    ]);
    return;
  }

  if (thing === 'payments' && method === 'POST') {
    const week = date(b.week);
    const target = Number(b.employee_id) || me.id;
    const emp = await one(env, 'SELECT dues_from FROM employees WHERE id=?', target);
    if (week !== monday(week) || week < emp.dues_from || week > monday(today(env))) throw new Fail(400, 'That week cannot be paid.');
    const old = await env.DB.prepare('SELECT amount FROM locked_dues WHERE employee_id=? AND week=?').bind(target, week).first();
    const amount = old ? old.amount : money((await one(env, "SELECT value FROM settings WHERE key='weekly_payment'")).value);
    if (b.status === 'reported') {
      if (target !== me.id) throw new Fail(403, 'You can only report your own payment.');
      return run(env, "INSERT OR IGNORE INTO payments (employee_id,week,amount,status) VALUES (?,?,?,'reported')", target, week, amount);
    }
    needManager(me);
    if (b.status === 'owing') return run(env, 'DELETE FROM payments WHERE employee_id=? AND week=?', target, week);
    if (b.status !== 'paid' && b.status !== 'waived') throw new Fail(400, 'Unknown status.');
    return run(env, `INSERT INTO payments (employee_id,week,amount,status,confirmed_by) VALUES (?,?,?,?,?)
      ON CONFLICT(employee_id,week) DO UPDATE SET status=excluded.status, confirmed_by=excluded.confirmed_by`, target, week, amount, b.status, me.id);
  }

  if (thing === 'settings' && method === 'POST') {
    needManager(me);
    const values = {
      business_name: str(b.business_name, 80) || 'Alpha Mail Courier',
      account_number: str(b.account_number, 40),
      weekly_payment: String(money(b.weekly_payment)),
      announcement: str(b.announcement, 2000),
    };
    // Lock in the old amount for weeks already owed, so a price change is not backdated.
    const data = await allData(env, me);
    if (values.weekly_payment !== data.settings.weekly_payment) {
      const owed = data.dues.filter(d => d.status === 'owing' && d.week < data.thisWeek);
      for (let i = 0; i < owed.length; i += 50) await env.DB.batch(owed.slice(i, i + 50).map(d =>
        env.DB.prepare('INSERT OR IGNORE INTO locked_dues VALUES (?,?,?)').bind(d.employee_id, d.week, d.amount)));
    }
    return env.DB.batch(Object.entries(values).map(([k, v]) => env.DB.prepare('INSERT OR REPLACE INTO settings VALUES (?,?)').bind(k, v)));
  }
  throw new Fail(404, 'Not found.');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/auth/login') return await login(env, url);
      if (url.pathname === '/auth/callback') return await callback(req, env, url);
      if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });

      const me = await currentUser(req, env);
      if (!me) throw new Fail(401, 'Please log in.');
      if (req.method !== 'GET') {
        if (req.headers.get('origin') !== url.origin) throw new Fail(403, 'Blocked request.');
        if (url.pathname === '/api/logout') {
          await run(env, 'DELETE FROM sessions WHERE token_hash=?', await sha256(cookies(req).session));
          return json({ ok: true }, 200, { 'set-cookie': cookie('session', '', 0, url) });
        }
        const body = await req.json().catch(() => ({}));
        await route(env, me, req.method, url.pathname, body || {});
        return json({ ok: true });
      }
      if (url.pathname === '/api/data') return json(await allData(env, me));
      throw new Fail(404, 'Not found.');
    } catch (err) {
      if (err instanceof Fail) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Something went wrong.' }, 500);
    }
  },
};
