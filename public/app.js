const app = document.getElementById('app');
let D, editingShift = null, shiftsOf = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cash = n => '$' + Number(n).toLocaleString('en-US');
const emp = id => D.employees.find(e => e.id === id);
const nameOf = id => esc(emp(id)?.name ?? '—');
const total = (list, f) => list.reduce((a, x) => a + f(x), 0);
const earned = id => total(D.shifts.filter(s => s.employee_id === id), s => s.earnings);
const owed = id => total(D.dues.filter(d => d.employee_id === id && d.status === 'owing'), d => d.amount);
const table = (heads, rows, empty) => rows.length
  ? `<div class="scroll"><table><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table></div>`
  : `<p class="muted">${empty}</p>`;
const card = (title, body) => `<section class="card"><h2>${title}</h2>${body}</section>`;
const stat = (label, value) => `<div class="card"><span class="muted">${label}</span><b>${value}</b></div>`;
const tag = s => `<span class="tag ${s}">${{ paid: 'Paid', owing: 'Owing', reported: 'Awaiting check', waived: 'Waived' }[s]}</span>`;
const btn = (act, label, data = {}) => `<button class="ghost" data-act="${act}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;
const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const check = (label, name, on) => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}> ${label}</label>`;

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(t.timer); t.timer = setTimeout(() => t.style.display = 'none', 4000);
}
async function api(path, body, method = 'POST') {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (res.status === 401) { showLogin(); return false; }
  if (!res.ok) { toast((await res.json().catch(() => ({}))).error || 'Something went wrong.'); return false; }
  return true;
}
async function load() {
  const res = await fetch('/api/data');
  if (res.status === 401) return showLogin();
  if (!res.ok) return app.innerHTML = '<p class="center">Could not load. Refresh to try again.</p>';
  D = await res.json();
  render();
}
function showLogin() {
  const why = {
    role: 'Your Discord account does not have the employee role.',
    server: 'Join the business Discord server first.',
    inactive: 'Your employee profile is deactivated. Speak to management.',
    login: 'Discord login did not finish. Try again.',
  }[new URLSearchParams(location.search).get('error')];
  app.innerHTML = `<div class="card login"><h2>Employee Portal</h2>${why ? `<p class="owing">${why}</p>` : ''}<a class="btn" href="/auth/login">Log in with Discord</a></div>`;
}

const pages = {
  home() {
    const me = D.me.id, week = D.dues.find(d => d.employee_id === me && d.week === D.thisWeek);
    const weekShifts = D.shifts.filter(s => s.date >= D.thisWeek);
    const board = D.employees.filter(e => e.active).map(e => [e, earned(e.id)]).sort((a, b) => b[1] - a[1]);
    return (D.settings.announcement ? card('Announcement', `<p style="white-space:pre-wrap;margin:0">${esc(D.settings.announcement)}</p>`) : '') +
      `<div class="stats">${stat('My earnings', cash(earned(me)))}${stat('I owe the business', cash(owed(me)))}${stat('This week', week ? tag(week.status) : '—')}${stat('Team earnings this week', cash(total(weekShifts, s => s.earnings)))}${stat('Business account', esc(D.settings.account_number))}</div>` +
      card('Earnings leaderboard', table(['Employee', 'Team', 'Total earned'], board.map(([e, n]) => `<tr><td>${esc(e.name)}</td><td>${esc(e.team) || '—'}</td><td>${cash(n)}</td></tr>`), 'No staff yet.'));
  },
  shifts() {
    const who = shiftsOf ?? D.me.id;
    const s = D.shifts.find(x => x.id === editingShift) || {};
    const mine = who === D.me.id, canEdit = mine || D.me.manager;
    const list = D.shifts.filter(x => x.employee_id === who);
    const picker = `<label>Viewing<select id="who">${D.employees.map(e => `<option value="${e.id}" ${e.id === who ? 'selected' : ''}>${esc(e.name)}${e.id === D.me.id ? ' (me)' : ''}</option>`).join('')}</select></label>`;
    const plates = [...new Set([...D.vans.map(v => v.plate), s.plate].filter(Boolean))];
    const current = s.plate ?? D.vans.find(v => v.current_id === who)?.plate;
    const form = !canEdit ? '' : card(s.id ? 'Edit shift' : mine ? 'Record a shift' : `Record a shift for ${nameOf(who)}`,
      `<form class="row" data-form="shift">
      ${field('Date', 'date', s.date || D.today, `type="date" max="${D.today}" required`)}
      ${field('Earnings ($)', 'earnings', s.earnings ?? '', 'type="number" min="0" step="1" required')}
      <label>License plate<select name="plate"><option value="">None</option>${plates.map(p => `<option ${p === current ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      ${field('Issue notes', 'notes', s.notes || '', 'maxlength="500"')}
      <button>${s.id ? 'Save changes' : 'Add shift'}</button>${s.id ? btn('cancel-edit', 'Cancel') : ''}</form>`);
    return `<p>${picker}</p>` + form + card(`Shifts · ${list.length} · ${cash(earned(who))}`, table(['#', 'Date', 'Earnings', 'Plate', 'Issue notes', ''],
      list.map((x, i) => `<tr><td>${list.length - i}</td><td>${x.date}</td><td>${cash(x.earnings)}</td><td>${esc(x.plate)}</td><td class="wrap">${esc(x.notes)}</td><td>${canEdit ? btn('edit-shift', 'Edit', { id: x.id }) + ' ' + btn('delete-shift', 'Delete', { id: x.id }) : ''}</td></tr>`), 'No shifts recorded yet.'));
  },
  team() {
    const rows = list => list.map(e => `<tr><td>${esc(e.name)}${e.active ? '' : ' <span class="muted">(inactive)</span>'}</td><td>${esc(e.title) || 'Employee'}</td><td>${esc(e.team) || '—'}</td><td>${esc(e.fleet_manager) || '—'}</td><td>${esc(D.vans.find(v => v.current_id === e.id)?.plate) || '—'}</td><td>${e.join_date}</td><td>${cash(earned(e.id))}</td><td>${D.me.manager ? btn('edit-emp', 'Edit', { id: e.id }) : ''}</td></tr>`);
    const heads = ['Name', 'Role', 'Team', 'Fleet manager', 'Van', 'Joined', 'Earned', ''];
    const list = D.employees.filter(e => e.active || D.me.manager);
    return card('Management team', table(heads, rows(list.filter(e => e.title)), 'Managers can give someone a role title with Edit.')) +
      card('Employees', table(heads, rows(list.filter(e => !e.title)), 'No employees yet.'));
  },
  fleet() {
    const groups = {};
    D.vans.forEach(v => (groups[[v.team && v.team + ' Team', v.model].filter(Boolean).join(' · ') || 'Vans'] ??= []).push(v));
    const yes = b => b ? '<span class="paid">Yes</span>' : '<span class="muted">No</span>';
    const sections = Object.entries(groups).map(([g, vans]) => card(esc(g), table(['Plate', 'Currently used by', 'Last used by', 'F/U?', 'Radio?', ''],
      vans.map(v => `<tr><td>${esc(v.plate)}</td><td>${v.current_id ? nameOf(v.current_id) : '<span class="muted">Free</span>'}</td><td>${nameOf(v.last_id)}</td><td>${yes(v.fu)}</td><td>${yes(v.radio)}</td><td>${!v.current_id ? btn('take', 'Take van', { id: v.id }) : v.current_id === D.me.id || D.me.manager ? btn('return', 'Return', { id: v.id }) : ''} ${D.me.manager ? btn('edit-van', 'Edit', { id: v.id }) : ''}</td></tr>`), '')));
    return (D.me.manager ? `<p><button data-act="edit-van">Add a van</button></p>` : '') + (sections.join('') || card('Fleet', '<p class="muted">No vans added yet.</p>'));
  },
  payments() {
    const rows = D.dues.filter(d => D.me.manager ? d.status !== 'paid' && d.status !== 'waived' || d.week === D.thisWeek : d.employee_id === D.me.id)
      .sort((a, b) => b.week.localeCompare(a.week))
      .map(d => {
        const k = { id: d.employee_id, week: d.week };
        const actions = D.me.manager
          ? (d.status === 'paid' || d.status === 'waived' ? btn('pay', 'Undo', { ...k, status: 'owing' })
            : btn('pay', 'Mark paid', { ...k, status: 'paid' }) + ' ' + btn('pay', 'Waive', { ...k, status: 'waived' }) + (d.status === 'reported' ? ' ' + btn('pay', 'Reject', { ...k, status: 'owing' }) : '')) : '';
        const report = d.employee_id === D.me.id && d.status === 'owing' ? btn('pay', 'I have paid', { ...k, status: 'reported' }) + ' ' : '';
        return `<tr><td>Week of ${d.week}</td><td>${nameOf(d.employee_id)}</td><td>${cash(d.amount)}</td><td>${tag(d.status)}</td><td>${report}${actions}</td></tr>`;
      });
    return card('Weekly company payment', `<p>${cash(D.settings.weekly_payment)} each week (Monday to Sunday) to account <b>${esc(D.settings.account_number)}</b>.</p>` +
      table(['Week', 'Employee', 'Amount', 'Status', ''], rows, 'Nothing to show.')) +
      (D.me.manager ? card('All time', table(['Employee', 'Paid to business', 'Still owing'], D.employees.map(e => `<tr><td>${esc(e.name)}</td><td>${cash(total(D.dues.filter(d => d.employee_id === e.id && d.status === 'paid'), d => d.amount))}</td><td>${cash(owed(e.id))}</td></tr>`), '')) : '');
  },
  settings() {
    if (!D.me.manager) return card('Settings', '<p>Managers only.</p>');
    const s = D.settings;
    return card('Business settings', `<form class="row" data-form="settings">
      ${field('Business name', 'business_name', s.business_name)}
      ${field('Account number', 'account_number', s.account_number)}
      ${field('Weekly payment ($)', 'weekly_payment', s.weekly_payment, 'type="number" min="0" required')}
      <label>Announcement<textarea name="announcement">${esc(s.announcement)}</textarea></label><button>Save</button></form>`);
  },
};

function render() {
  const page = pages[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
  const tabs = { home: 'Dashboard', shifts: 'Shifts', team: 'Team', fleet: 'Fleet', payments: 'Payments', ...(D.me.manager && { settings: 'Settings' }) };
  document.title = D.settings.business_name;
  app.innerHTML = `<header><h1>${esc(D.settings.business_name)}</h1><span>${nameOf(D.me.id)}${D.me.manager ? ' <span class="tag reported">Manager</span>' : ''}</span>${btn('logout', 'Log out')}</header>
    <nav>${Object.entries(tabs).map(([k, v]) => `<a href="#${k}" class="${k === page ? 'on' : ''}">${v}</a>`).join('')}</nav><main>${pages[page]()}</main>`;
}

function dialog(title, inner, onSave, onDelete) {
  const d = document.createElement('dialog');
  d.innerHTML = `<h2>${title}</h2><form class="row">${inner}<button>Save</button><button type="button" class="ghost" data-x>Cancel</button>${onDelete ? '<button type="button" class="ghost" data-del>Delete</button>' : ''}</form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.querySelector('[data-x]').onclick = () => d.close();
  d.querySelector('[data-del]')?.addEventListener('click', async () => { if (confirm('Delete this?') && await onDelete()) { d.close(); load(); } });
  d.querySelector('form').onsubmit = async ev => { ev.preventDefault(); if (await onSave(formData(ev.target))) { d.close(); load(); } };
  d.showModal();
}
const formData = f => {
  const o = Object.fromEntries(new FormData(f));
  f.querySelectorAll('[type=checkbox]').forEach(c => o[c.name] = c.checked);
  return o;
};

app.addEventListener('submit', async ev => {
  ev.preventDefault();
  const button = ev.target.querySelector('button');
  button.disabled = true; // stops double clicks adding a shift twice
  const body = formData(ev.target);
  let ok;
  if (ev.target.dataset.form === 'shift') {
    ok = await api('/api/shifts' + (editingShift ? '/' + editingShift : ''), { ...body, employee_id: shiftsOf ?? D.me.id });
    if (ok) editingShift = null;
  } else ok = await api('/api/settings', body);
  if (ok) load(); else button.disabled = false;
});
app.addEventListener('change', ev => { if (ev.target.id === 'who') { shiftsOf = Number(ev.target.value); editingShift = null; render(); } });
app.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const { act, status, week } = b.dataset, id = Number(b.dataset.id) || 0;
  if (act === 'logout') { if (await api('/api/logout')) showLogin(); return; }
  if (act === 'edit-shift') { editingShift = id; render(); return scrollTo(0, 0); }
  if (act === 'cancel-edit') { editingShift = null; return render(); }
  if (act === 'delete-shift') { if (confirm('Delete this shift?') && await api('/api/shifts/' + id, null, 'DELETE')) load(); return; }
  if (act === 'take' || act === 'return') { await api(`/api/vans/${id}/${act}`); return load(); }
  if (act === 'pay') { await api('/api/payments', { employee_id: id, week, status }); return load(); }
  if (act === 'edit-emp') {
    const e = emp(id);
    return dialog('Edit employee', field('Name', 'name', e.name, 'required') + field('Role title (blank for regular staff)', 'title', e.title) +
      field('Team', 'team', e.team, 'list="teams"') + '<datalist id="teams"><option>Alpha<option>Bravo<option>Charlie</datalist>' +
      field('Fleet manager', 'fleet_manager', e.fleet_manager) + field('Join date', 'join_date', e.join_date, 'type="date" required') + check('Active', 'active', e.active),
      body => api('/api/employees/' + id, body));
  }
  if (act === 'edit-van') {
    const v = D.vans.find(x => x.id === id) || {};
    return dialog(v.id ? 'Edit van' : 'Add a van', field('License plate', 'plate', v.plate, 'required') + field('Team', 'team', v.team) + field('Model', 'model', v.model) + check('F/U', 'fu', v.fu) + check('Radio', 'radio', v.radio),
      body => api('/api/vans' + (v.id ? '/' + v.id : ''), body), v.id && (() => api('/api/vans/' + v.id, null, 'DELETE')));
  }
});
addEventListener('hashchange', () => { if (D) { editingShift = null; render(); } });
load();
