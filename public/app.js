let D; // utilidades de fechas (dates.js)
let currentTab = 0;
let currentKind = 0; // 0=datetime, 1=date, 2=week
let reminders = [];
let tasks = [];
let signedIn = false;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

const $ = (id) => document.getElementById(id);
const tabs = document.querySelectorAll('.tab-button');
const views = document.querySelectorAll('.tab-view');

// Los títulos pueden venir de Grok Bot: nunca se insertan como HTML.
function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function markTab() {
  tabs.forEach((t, i) => {
    t.classList.toggle('bg-zinc-800', i === currentTab);
    t.classList.toggle('text-white', i === currentTab);
  });
  views.forEach((v, i) => v.classList.toggle('hidden', i !== currentTab));
}

function switchTab(n) {
  currentTab = n;
  markTab();
  refresh();
}

function setKind(n) {
  currentKind = n;
  document.querySelectorAll('.kind-btn').forEach((b, i) => {
    for (const c of ['border-yellow-400', 'bg-yellow-400/10', 'text-yellow-400']) b.classList.toggle(c, i === n);
    b.classList.toggle('border-zinc-700', i !== n);
    b.setAttribute('aria-pressed', i === n);
  });
  $('datetime-fields').classList.toggle('hidden', n === 2);
  $('time-field').classList.toggle('hidden', n !== 0);
  $('week-fields').classList.toggle('hidden', n !== 2);
}

function showStatus(message) {
  $('status').textContent = message;
  $('status').classList.toggle('hidden', !message);
}

async function api(path, options = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`/api${path}${sep}tz=${encodeURIComponent(tz)}`, {
    method: options.method || 'GET',
    headers: { 'content-type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') showLogin();
    const err = new Error(data.error || 'Error del servidor');
    err.status = res.status;
    throw err;
  }
  return data;
}

function setSignedIn(value) {
  signedIn = value;
  document.querySelectorAll('.signed-in').forEach((el) => el.classList.toggle('hidden', !value));
}

function showLogin() {
  setSignedIn(false);
  if (!$('login-dialog').open) $('login-dialog').showModal();
}

async function login(event) {
  event.preventDefault();
  $('login-error').textContent = '';
  try {
    await api('/login', { method: 'POST', body: { password: $('password').value } });
    $('password').value = '';
    $('login-dialog').close();
    await refresh();
  } catch (e) {
    $('login-error').textContent = e.message;
  }
}

async function logout() {
  try {
    await api('/logout', { method: 'POST' });
    window.location.reload();
  } catch (e) {
    showStatus(e.message);
  }
}

// Ejecuta un cambio, muestra el error si falla y vuelve a cargar.
async function change(path, options) {
  try {
    await api(path, options);
    await refresh();
  } catch (e) {
    if (e.status !== 401) showStatus(e.message);
  }
}

const dayOf = (r) => (r.kind === 'date' ? r.onDate : r.startsAt ? D.civilOfInstant(r.startsAt, tz) : null);
const sortKey = (r) => (r.kind === 'week' ? D.isoWeekStart(r.weekYear, r.weekNumber) : dayOf(r) + (r.startsAt || ''));
const byDate = (a, b) => sortKey(a).localeCompare(sortKey(b));

function whenLabel(r) {
  if (r.kind === 'week') return `${D.weekRangeLabel(r.weekYear, r.weekNumber)}, sin día fijo`;
  const day = D.cap(D.formatCivil(dayOf(r), { weekday: true, year: false }));
  return r.kind === 'date' ? `${day}, todo el día` : `${day}, ${D.timeOfInstant(r.startsAt, tz)}`;
}

function card(item, isTask) {
  const base = isTask ? 'tasks' : 'reminders';
  const check = item.done ? 'bg-emerald-400 border-emerald-400 text-white' : 'border-zinc-600 hover:border-yellow-400';
  return `
    <div class="reminder-card bg-zinc-900 border border-zinc-800 hover:border-yellow-400/30 p-5 rounded-3xl flex items-start gap-4">
      <button type="button" onclick="toggleDone('${base}', '${item.id}', ${!item.done})"
              aria-label="${item.done ? 'Marcar como pendiente' : 'Marcar como hecho'}: ${esc(item.title)}"
              class="w-8 h-8 shrink-0 rounded-xl border-2 flex items-center justify-center text-xl transition-all ${check}">${item.done ? '✓' : ''}</button>
      <div class="flex-1 min-w-0">
        <div class="font-medium text-lg break-words ${item.done ? 'line-through text-zinc-500' : ''}">${esc(item.title)}</div>
        ${item.notes ? `<div class="text-zinc-400 text-sm mt-1 break-words">${esc(item.notes)}</div>` : ''}
        ${isTask ? '' : `<div class="text-xs text-yellow-400/70 mt-2"><i class="fa-solid fa-clock"></i> ${esc(whenLabel(item))}</div>`}
      </div>
      <button type="button" onclick="removeItem('${base}', '${item.id}')" aria-label="Borrar: ${esc(item.title)}"
              class="text-zinc-600 hover:text-red-400 transition-colors p-2"><i class="fa-solid fa-trash"></i></button>
    </div>`;
}

function section(title, items, isTask = false) {
  if (!items.length) return '';
  return `<div>
    <div class="uppercase text-xs tracking-widest text-zinc-500 mb-4">${title}</div>
    <div class="space-y-3">${items.map((i) => card(i, isTask)).join('')}</div>
  </div>`;
}

function page(title, body, empty, action = '') {
  return `<div class="flex justify-between items-center"><div class="text-2xl font-semibold title-font">${title}</div>${action}</div>`
    + (body || `<div class="bg-zinc-900 border border-dashed border-zinc-700 rounded-3xl p-12 text-center text-zinc-400">${empty}</div>`);
}

function render() {
  const today = D.civilToday(tz);
  const { year, week } = D.isoWeek(today);
  const start = D.isoWeekStart(year, week);
  const end = D.addDays(start, 6);
  const isThisWeek = (r) => r.kind === 'week' && r.weekYear === year && r.weekNumber === week;
  const all = [...reminders].sort(byDate);
  const pending = all.filter((r) => !r.done);
  const openTasks = tasks.filter((t) => !t.done);

  if (currentTab === 0) {
    $('today-content').innerHTML = page('Hoy',
      section('Atrasados', pending.filter((r) => (r.kind === 'week' ? D.isoWeekStart(r.weekYear, r.weekNumber) < start : dayOf(r) < today)))
      + section('Para hoy', all.filter((r) => dayOf(r) === today))
      + section('Esta semana, sin día fijo', pending.filter(isThisWeek))
      + section('Tareas generales', openTasks, true),
      'Nada pendiente para hoy. ¡Bien hecho!');
  } else if (currentTab === 1) {
    let body = section('Sin día fijo', all.filter(isThisWeek));
    for (let day = start; day <= end; day = D.addDays(day, 1)) {
      body += section(D.cap(D.formatCivil(day, { weekday: true, year: false })), all.filter((r) => dayOf(r) === day));
    }
    $('week-content').innerHTML = page(D.weekRangeLabel(year, week), body, 'Nada para esta semana.');
  } else if (currentTab === 2) {
    $('upcoming-content').innerHTML = page('Próximos',
      section('Pendientes', pending.filter((r) => (r.kind === 'week' ? D.isoWeekStart(r.weekYear, r.weekNumber) >= start : dayOf(r) >= today))),
      'No hay próximos recordatorios.');
  } else if (currentTab === 3) {
    $('tasks-content').innerHTML = page('Tareas generales',
      section('Pendientes', openTasks, true) + section('Hechas', tasks.filter((t) => t.done), true),
      'No hay tareas.',
      '<button type="button" onclick="addTask()" aria-label="Nueva tarea" class="text-yellow-400 hover:text-yellow-300 p-2"><i class="fa-solid fa-plus"></i></button>');
  } else {
    $('history-content').innerHTML = page('Historial',
      section('Recordatorios hechos', all.filter((r) => r.done).reverse()),
      'Todavía no hay recordatorios hechos.',
      '<button type="button" onclick="exportCsv()" class="text-yellow-400 hover:text-yellow-300 text-sm font-medium p-2"><i class="fa-solid fa-download"></i> Exportar todo</button>');
  }
}

async function refresh() {
  try {
    const [data, taskData] = await Promise.all([api('/reminders?scope=all'), api('/tasks')]);
    reminders = data.reminders;
    tasks = taskData.tasks;
    showStatus('');
    setSignedIn(true);
    render();
  } catch (e) {
    if (e.status !== 401) showStatus(e.message);
  }
}

function toggleDone(base, id, done) {
  return change(`/${base}/${id}`, { method: 'PATCH', body: { done } });
}

function removeItem(base, id) {
  if (confirm('¿Borrar definitivamente?')) return change(`/${base}/${id}`, { method: 'DELETE' });
}

// Las comillas protegen separadores y saltos de línea; el apóstrofo evita que
// Excel ejecute como fórmula un texto que empiece por =, +, - o @.
function csvCell(value) {
  const text = String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&");
  return `"${text.replaceAll('"', '""')}"`;
}

function toCsv() {
  const kinds = { datetime: 'Con hora', date: 'Solo día', week: 'Semana' };
  const rows = [['Tipo', 'Título', 'Fecha', 'Hora', 'Semana', 'Notas', 'Hecho', 'Creado']];
  for (const r of [...reminders].sort(byDate)) {
    rows.push([
      kinds[r.kind], r.title, dayOf(r),
      r.startsAt ? D.timeOfInstant(r.startsAt, tz) : '',
      r.kind === 'week' ? D.formatWeek(r.weekYear, r.weekNumber) : '',
      r.notes, r.done ? 'Sí' : 'No', D.civilOfInstant(r.createdAt, tz),
    ]);
  }
  for (const t of tasks) rows.push(['Tarea', t.title, '', '', '', t.notes, t.done ? 'Sí' : 'No', D.civilOfInstant(t.createdAt, tz)]);
  // Con BOM y punto y coma, Excel en español separa columnas y respeta las tildes.
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n');
}

async function exportCsv() {
  await refresh();
  if (!signedIn) return;
  const url = URL.createObjectURL(new Blob([toCsv()], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `recorda-${D.civilToday(tz)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function addTask() {
  const title = prompt('Nueva tarea:');
  if (title?.trim()) return change('/tasks', { method: 'POST', body: { title } });
}

function addNew() {
  const today = D.civilToday(tz);
  const { year, week } = D.isoWeek(today);
  setKind(0);
  $('title').value = '';
  $('notes').value = '';
  $('date').value = today;
  $('time').value = '09:00';
  $('week-input').value = D.formatWeek(year, week);
  $('new-dialog').showModal();
  $('title').focus();
}

function closeDialog() {
  $('new-dialog').close();
}

async function saveReminder() {
  const title = $('title').value.trim();
  if (!title) return alert('El título es obligatorio');
  const body = { title, notes: $('notes').value.trim(), kind: ['datetime', 'date', 'week'][currentKind] };
  if (currentKind !== 2) body.date = $('date').value;
  if (currentKind === 0) body.time = $('time').value;
  if (currentKind === 2) body.week = $('week-input').value;
  try {
    await api('/reminders', { method: 'POST', body });
    closeDialog();
    await refresh();
  } catch (e) {
    alert(e.message);
  }
}

window.addEventListener('load', async () => {
  D = await import('/dates.js');
  $('login-form').addEventListener('submit', login);
  $('login-dialog').addEventListener('cancel', (e) => e.preventDefault());
  markTab();
  await refresh();
  setInterval(() => { if (!document.querySelector('dialog[open]')) refresh(); }, 30000);
});

document.addEventListener('keydown', (e) => {
  if (e.key === '/' && signedIn && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    addNew();
  }
});
