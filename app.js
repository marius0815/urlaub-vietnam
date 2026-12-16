// Vietnam-Reiseplaner – Frontend (Vanilla JS, keine Build-Tools)
'use strict';

const STATUS = [
  { id: 'offen', label: 'Offen' },
  { id: 'in-arbeit', label: 'In Arbeit' },
  { id: 'erledigt', label: 'Erledigt' },
];
const BUDGET_CATEGORIES = ['Flüge', 'Unterkunft', 'Transport vor Ort', 'Essen & Trinken', 'Aktivitäten', 'Visum & Gebühren', 'Versicherung', 'Gesundheit', 'Ausrüstung', 'Sonstiges'];

const state = { structure: { groups: [] }, trip: {}, sections: {} };

// ---------- Hilfsfunktionen ----------
const $ = sel => document.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = n => (Number(n) || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const fmtDate = d => d ? new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const statusLabel = id => (STATUS.find(s => s.id === id) || STATUS[0]).label;

// Statische Fassung (GitHub Pages): Daten aus daten.json, nur lesen
const STATIC = !!window.STATIC_MODE;
let staticData = null;

async function api(path, opts = {}) {
  if (STATIC) {
    if (opts.method && opts.method !== 'GET') throw new Error('Lesemodus – Änderungen nur in der lokalen App');
    staticData = staticData || await (await fetch('daten.json', { cache: 'no-store' })).json();
    if (path.startsWith('sections/')) return staticData.sections[path.slice(9)] || {};
    return { structure: staticData.structure, trip: staticData.trip, sections: staticData.sections, destinations: staticData.dest }[path];
  }
  const res = await fetch('/api/' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 1800);
}

// Minimaler Markdown-Renderer (Überschriften, Listen, fett/kursiv, Links, Code, Tabellen)
function md(src) {
  const inline = s => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const lines = String(src || '').split(/\r?\n/);
  let html = '', list = false, table = false;
  const close = () => { if (list) { html += '</ul>'; list = false; } if (table) { html += '</table>'; table = false; } };
  for (const line of lines) {
    const t = line.trim();
    if (/^([-*]|\d+\.) /.test(t)) {
      if (table) close();
      if (!list) { html += '<ul>'; list = true; }
      html += `<li>${inline(t.replace(/^([-*]|\d+\.) /, ''))}</li>`;
    } else if (/^\|.*\|$/.test(t)) {
      if (list) close();
      if (/^\|[\s:|-]+\|$/.test(t)) continue;
      if (!table) { html += '<table>'; table = true; }
      html += '<tr>' + t.slice(1, -1).split('|').map(c => `<td>${inline(c.trim())}</td>`).join('') + '</tr>';
    } else {
      close();
      if (/^#{1,4} /.test(t)) html += `<h4>${inline(t.replace(/^#+ /, ''))}</h4>`;
      else if (t) html += `<p>${inline(t)}</p>`;
    }
  }
  close();
  return html;
}

function allSections() {
  return state.structure.groups.flatMap(g => g.sections.map(s => ({ ...s, group: g })));
}
function sectionData(id) {
  return state.sections[id] || (state.sections[id] = { status: 'offen', summary: '', entries: [], todos: [], items: [] });
}
async function saveSection(id) {
  const data = sectionData(id);
  const r = await api('sections/' + id, { method: 'PUT', body: data });
  data.updatedAt = r.updatedAt;
  renderNav();
  toast('Gespeichert');
}

// ---------- Dialog (schließt nur über Buttons) ----------
const dlg = $('#dialog');
dlg.addEventListener('cancel', e => e.preventDefault()); // ESC blockieren

function openDialog({ title, fields, values = {}, onSave, onDelete }) {
  $('#dialog-title').textContent = title;
  const parts = fields.map(f => {
    const v = values[f.name] ?? f.default ?? '';
    let input;
    if (f.type === 'textarea') input = `<textarea name="${f.name}" placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    else if (f.type === 'select') input = `<select name="${f.name}">${f.options.map(o => {
      const [val, lab] = Array.isArray(o) ? o : [o, o];
      return `<option value="${esc(val)}" ${val === v ? 'selected' : ''}>${esc(lab)}</option>`;
    }).join('')}</select>`;
    else if (f.type === 'checkbox') input = `<input type="checkbox" name="${f.name}" ${v ? 'checked' : ''} style="width:auto">`;
    else input = `<input type="${f.type || 'text'}" name="${f.name}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}" ${f.step ? `step="${f.step}"` : ''}>`;
    return { half: f.half, html: `<div class="field"><label>${esc(f.label)}</label>${input}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</div>` };
  });
  // Je zwei aufeinanderfolgende "half"-Felder nebeneinander
  let body = '';
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].half && parts[i + 1]?.half) { body += `<div class="field-row">${parts[i].html}${parts[i + 1].html}</div>`; i++; }
    else body += parts[i].html;
  }
  $('#dialog-body').innerHTML = body;

  const del = $('#dialog-delete');
  del.hidden = !onDelete;
  del.onclick = async () => {
    if (!confirm('Wirklich löschen?')) return;
    await onDelete(); dlg.close();
  };
  $('#dialog-cancel').onclick = () => dlg.close();
  $('#dialog-form').onsubmit = async e => {
    e.preventDefault();
    const out = {};
    for (const f of fields) {
      const el = e.target.elements[f.name];
      out[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
    }
    await onSave(out);
    dlg.close();
  };
  dlg.showModal();
  dlg.querySelector('input, textarea, select')?.focus();
}

// ---------- Navigation ----------
function renderNav() {
  let route = location.hash.replace(/^#\/?/, '');
  if (route.startsWith('ziel/')) route = 's/ziele';
  const link = (href, icon, label, status) =>
    `<a class="nav-link ${route === href ? 'active' : ''}" href="#/${href}"><span>${icon}</span><span class="label">${esc(label)}</span>${status ? `<span class="dot ${status}" title="${statusLabel(status)}"></span>` : ''}</a>`;
  let html = `<div class="nav-group">${link('', '🏠', 'Übersicht')}${link('eckdaten', '📅', 'Reise-Eckdaten')}</div>`;
  for (const g of state.structure.groups) {
    html += `<div class="nav-group"><h3>${g.icon || ''} ${esc(g.title)}</h3>`;
    html += g.sections.map(s => link('s/' + s.id, s.icon || '•', s.title, s.view ? null : sectionData(s.id).status)).join('');
    html += '</div>';
  }
  $('#nav').innerHTML = html;
  $('#brand-title').textContent = state.trip.title || 'Vietnam-Urlaub';
  $('#brand-sub').textContent = state.trip.startDate ? periodLabel() : 'Reiseplaner';
}

// ---------- Seiten ----------
function renderDashboard() {
  const t = state.trip;
  const days = t.startDate ? Math.ceil((new Date(t.startDate) - new Date()) / 864e5) : null;
  const dur = t.startDate && t.endDate ? Math.round((new Date(t.endDate) - new Date(t.startDate)) / 864e5) + 1 : null;
  const budget = budgetTotals();
  const openTodos = allSections().flatMap(s => (sectionData(s.id).todos || []).filter(x => !x.done).map(x => ({ ...x, section: s })))
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const recent = allSections().filter(s => sectionData(s.id).updatedAt)
    .sort((a, b) => sectionData(b.id).updatedAt.localeCompare(sectionData(a.id).updatedAt)).slice(0, 6);

  let html = `<div class="card hero">
    <div style="display:flex;align-items:flex-start;gap:12px">
      <div style="flex:1"><h1>🇻🇳 ${esc(t.title || 'Vietnam-Urlaub')}</h1>
      <div>${t.startDate ? periodLabel() + (t.datesFixed ? '' : ' · genaue Daten noch offen') : 'Reisezeitraum noch nicht festgelegt'}</div></div>
      <button onclick="location.hash='#/eckdaten'">Eckdaten bearbeiten</button>
      <button id="publish" title="Lesefassung für Handy & Teilen auf GitHub Pages aktualisieren">📤 Online-Fassung aktualisieren</button>
    </div>
    <div class="facts">
      <div class="fact"><small>Countdown</small><strong>${days === null ? '–' : days > 0 ? `noch ${days} Tage` : days > -(dur || 0) ? 'Unterwegs! 🌴' : 'Vorbei'}</strong></div>
      <div class="fact"><small>${t.datesFixed ? 'Dauer' : 'Max. Dauer'}</small><strong>${dur ? dur + ' Tage' : '–'}</strong></div>
      <div class="fact"><small>Reisende</small><strong>${esc(t.travelers || '–')}</strong></div>
      <div class="fact"><small>Budget geplant</small><strong>${budget.planned ? eur(budget.planned) : (t.budgetTotal ? eur(t.budgetTotal) : '–')}</strong></div>
      <div class="fact"><small>Offene To-dos</small><strong>${openTodos.length}</strong></div>
    </div>
  </div>`;

  html += '<div class="grid">';
  for (const g of state.structure.groups) {
    const st = g.sections.map(s => sectionData(s.id).status);
    const n = st.length, d = st.filter(x => x === 'erledigt').length, w = st.filter(x => x === 'in-arbeit').length;
    html += `<div class="card group-card"><h2>${g.icon || ''} ${esc(g.title)}<span class="spacer"></span><span class="muted" style="font-size:13px;font-weight:400">${d}/${n}</span></h2>
      <div class="progress"><div class="p-done" style="width:${d / n * 100}%"></div><div class="p-work" style="width:${w / n * 100}%"></div></div>
      <div style="margin-top:10px">${g.sections.map(s => {
        const sd = sectionData(s.id);
        return `<a href="#/s/${s.id}" class="section-row"><span class="dot ${sd.status}"></span><span class="label">${s.icon || ''} ${esc(s.title)}</span><span class="count">${(sd.entries || []).length || ''}</span></a>`;
      }).join('')}</div></div>`;
  }
  html += '</div>';

  html += `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(380px,1fr))">
    <div class="card"><h2>✅ Nächste To-dos</h2>${openTodos.length ? openTodos.slice(0, 10).map(x =>
      `<div class="todo"><span>${esc(x.text)} <a class="muted" style="font-size:12px" href="#/s/${x.section.id}">· ${esc(x.section.title)}</a></span>${x.due ? `<span class="due">${fmtDate(x.due)}</span>` : ''}</div>`).join('')
      : '<div class="empty">Keine offenen To-dos.</div>'}</div>
    <div class="card"><h2>🕑 Zuletzt bearbeitet</h2>${recent.length ? recent.map(s =>
      `<a href="#/s/${s.id}" class="section-row" style="text-decoration:none;color:inherit"><span>${s.icon}</span><span class="label">${esc(s.title)}</span><span class="count">${new Date(sectionData(s.id).updatedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</span></a>`).join('')
      : '<div class="empty">Noch nichts bearbeitet.</div>'}</div>
  </div>`;
  return html;
}

function renderTrip() {
  const t = state.trip;
  return `<div class="page-head"><span class="page-icon">📅</span><div class="grow"><h1>Reise-Eckdaten</h1><p>Grunddaten der Reise – Basis für Countdown, Dauer und Budget.</p></div>
    <button class="primary" id="edit-trip">Bearbeiten</button></div>
    <div class="card"><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
      <div><small class="muted">Titel</small><div><strong>${esc(t.title || '–')}</strong></div></div>
      <div><small class="muted">Daten</small><div><strong>${t.datesFixed ? 'fest gebucht' : 'Rahmen – genaue Daten offen'}</strong></div></div>
      <div><small class="muted">${t.datesFixed ? 'Hinflug / Start' : 'Frühester Start'}</small><div><strong>${fmtDate(t.startDate) || '–'}</strong></div></div>
      <div><small class="muted">Rückkehr / Ende</small><div><strong>${fmtDate(t.endDate) || '–'}</strong></div></div>
      <div><small class="muted">Reisende</small><div><strong>${esc(t.travelers || '–')}</strong></div></div>
      <div><small class="muted">Budgetrahmen</small><div><strong>${t.budgetTotal ? eur(t.budgetTotal) : '–'}</strong></div></div>
    </div>
    ${t.notes ? `<div class="md" style="margin-top:14px">${md(t.notes)}</div>` : ''}</div>`;
}
function bindTrip() {
  $('#edit-trip').onclick = () => openDialog({
    title: 'Reise-Eckdaten bearbeiten',
    values: state.trip,
    fields: [
      { name: 'title', label: 'Titel' },
      { name: 'startDate', label: 'Start', type: 'date', half: true },
      { name: 'endDate', label: 'Ende', type: 'date', half: true },
      { name: 'datesFixed', label: 'Daten stehen fest (sonst: maximaler Rahmen, genaue Daten offen)', type: 'checkbox' },
      { name: 'travelers', label: 'Reisende', placeholder: 'z. B. 2 Erwachsene', half: true },
      { name: 'budgetTotal', label: 'Budgetrahmen (€)', type: 'number', half: true },
      { name: 'notes', label: 'Notizen', type: 'textarea', hint: 'Markdown möglich: **fett**, - Liste, [Link](https://…)' },
    ],
    onSave: async v => { state.trip = v; await api('trip', { method: 'PUT', body: v }); toast('Gespeichert'); render(); },
  });
}

function budgetTotals() {
  const items = sectionData('budget').items || [];
  return items.reduce((a, i) => ({ planned: a.planned + (Number(i.planned) || 0), actual: a.actual + (Number(i.actual) || 0) }), { planned: 0, actual: 0 });
}

function renderSection(id) {
  const s = allSections().find(x => x.id === id);
  if (!s) return '<div class="empty">Bereich nicht gefunden.</div>';
  const d = sectionData(id);
  const features = s.features || [];

  let html = `<div class="page-head"><span class="page-icon">${s.icon || ''}</span>
    <div class="grow"><h1>${esc(s.title)}</h1><p>${esc(s.description || '')}</p>
    ${d.updatedAt ? `<p style="font-size:12px">Zuletzt geändert: ${new Date(d.updatedAt).toLocaleString('de-DE')}</p>` : ''}</div>
    <select class="status" id="sec-status">${STATUS.map(x => `<option value="${x.id}" ${x.id === d.status ? 'selected' : ''}>${x.label}</option>`).join('')}</select></div>`;

  // Zusammenfassung / Fazit
  html += `<div class="card"><h2>📝 Zusammenfassung / Fazit<span class="spacer"></span><button class="small" id="edit-summary">Bearbeiten</button></h2>
    ${d.summary ? `<div class="md">${md(d.summary)}</div>` : '<div class="empty">Noch kein Fazit – hier kommt die Kurzfassung der Erkenntnisse hin.</div>'}</div>`;

  // Budget-Tabelle
  if (features.includes('budget')) {
    const items = d.items || [];
    const tot = budgetTotals();
    const rahmen = Number(state.trip.budgetTotal) || 0;
    html += `<div class="card"><h2>💰 Kostenpositionen<span class="spacer"></span><button class="small primary" id="add-item">+ Position</button></h2>
      ${items.length ? `<table class="budget"><thead><tr><th>Kategorie</th><th>Position</th><th class="num">Geplant</th><th class="num">Tatsächlich</th><th>Bezahlt</th></tr></thead><tbody>
      ${items.map(i => `<tr class="clickable" data-item="${i.id}"><td>${esc(i.category)}</td><td>${esc(i.title)}</td><td class="num">${eur(i.planned)}</td><td class="num">${i.actual ? eur(i.actual) : '–'}</td><td>${i.paid ? '✔️' : ''}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="2">Summe${rahmen ? ` (Rahmen ${eur(rahmen)}, Rest ${eur(rahmen - tot.planned)})` : ''}</td><td class="num">${eur(tot.planned)}</td><td class="num">${eur(tot.actual)}</td><td></td></tr></tfoot></table>`
      : '<div class="empty">Noch keine Positionen.</div>'}</div>`;
  }

  if (features.includes('climate-matrix')) html += renderClimateMatrix();

  html += renderEntriesAndTodos(d);
  return html;
}

// Einträge + To-dos (wiederverwendet für Bereiche und Ziele)
function renderEntriesAndTodos(d, entriesTitle = '📚 Recherche & Notizen') {
  let html = '';
  const entries = d.entries || [];
  html += `<div class="card"><h2>${entriesTitle} <span class="muted" style="font-weight:400;font-size:13px">(${entries.length})</span><span class="spacer"></span><button class="small primary" id="add-entry">+ Eintrag</button></h2>
    ${entries.length ? entries.map(e => `<div class="entry">
      <div class="entry-head"><h3>${esc(e.title)}</h3>${e.status ? `<span class="badge ${e.status}">${statusLabel(e.status)}</span>` : ''}<button class="icon" data-edit="${e.id}" title="Bearbeiten">✏️</button></div>
      ${e.body ? `<div class="md">${md(e.body)}</div>` : ''}
      <div class="entry-meta">${(e.tags || '').split(',').map(x => x.trim()).filter(Boolean).map(x => `<span class="tag">${esc(x)}</span>`).join('')}
        ${e.source ? `<span>Quelle: ${/^https?:/.test(e.source) ? `<a href="${esc(e.source)}" target="_blank" rel="noopener">${esc(e.source.replace(/^https?:\/\/(www\.)?/, '').slice(0, 50))}</a>` : esc(e.source)}</span>` : ''}
        ${e.updatedAt ? `<span>· ${fmtDate(e.updatedAt)}</span>` : ''}</div>
    </div>`).join('') : '<div class="empty">Noch keine Einträge.</div>'}</div>`;

  // To-dos
  const todos = d.todos || [];
  html += `<div class="card"><h2>☑️ To-dos <span class="muted" style="font-weight:400;font-size:13px">(${todos.filter(t => !t.done).length} offen)</span></h2>
    ${todos.map(t => `<div class="todo ${t.done ? 'done' : ''}"><input type="checkbox" data-todo="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span>${t.due ? `<span class="due">bis ${fmtDate(t.due)}</span>` : ''}<button class="icon" data-deltodo="${t.id}" title="Entfernen">✕</button></div>`).join('')}
    <form class="add-row" id="todo-form"><input name="text" placeholder="Neues To-do …" required><input name="due" type="date" style="flex:0 0 150px"><button class="small">Hinzufügen</button></form></div>`;
  return html;
}

function bindSection(id) {
  const d = sectionData(id);
  $('#sec-status').onchange = async e => { d.status = e.target.value; await saveSection(id); };

  $('#edit-summary').onclick = () => openDialog({
    title: 'Zusammenfassung bearbeiten', values: d,
    fields: [{ name: 'summary', label: 'Zusammenfassung / Fazit', type: 'textarea', hint: 'Markdown: # Überschrift, **fett**, - Liste, | Tabelle |, [Link](https://…)' }],
    onSave: async v => { d.summary = v.summary; await saveSection(id); render(); },
  });

  bindEntriesAndTodos(id);

  // Budget
  const itemFields = [
    { name: 'category', label: 'Kategorie', type: 'select', options: BUDGET_CATEGORIES, half: true },
    { name: 'title', label: 'Position', half: true },
    { name: 'planned', label: 'Geplant (€)', type: 'number', step: '0.01', half: true },
    { name: 'actual', label: 'Tatsächlich (€)', type: 'number', step: '0.01', half: true },
    { name: 'paid', label: 'Bezahlt', type: 'checkbox' },
  ];
  const addItem = $('#add-item');
  if (addItem) addItem.onclick = () => openDialog({
    title: 'Neue Kostenposition', fields: itemFields,
    onSave: async v => { d.items = d.items || []; d.items.push({ id: uid(), ...v }); await saveSection(id); render(); },
  });
  document.querySelectorAll('[data-item]').forEach(tr => tr.onclick = () => {
    const it = d.items.find(x => x.id === tr.dataset.item);
    openDialog({
      title: 'Kostenposition bearbeiten', fields: itemFields, values: it,
      onSave: async v => { Object.assign(it, v); await saveSection(id); render(); },
      onDelete: async () => { d.items = d.items.filter(x => x !== it); await saveSection(id); render(); },
    });
  });
}

function bindEntriesAndTodos(id) {
  const d = sectionData(id);
  const entryFields = [
    { name: 'title', label: 'Titel' },
    { name: 'body', label: 'Inhalt', type: 'textarea', hint: 'Markdown: # Überschrift, **fett**, - Liste, | Tabelle |, [Link](https://…)' },
    { name: 'source', label: 'Quelle / Link', placeholder: 'https://…', half: true },
    { name: 'tags', label: 'Tags', placeholder: 'kommagetrennt', half: true },
    { name: 'status', label: 'Status', type: 'select', options: [['', '–'], ...STATUS.map(s => [s.id, s.label])] },
  ];
  $('#add-entry').onclick = () => openDialog({
    title: 'Neuer Eintrag', fields: entryFields,
    onSave: async v => { d.entries = d.entries || []; d.entries.push({ id: uid(), ...v, updatedAt: new Date().toISOString() }); await saveSection(id); render(); },
  });
  document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const e = d.entries.find(x => x.id === b.dataset.edit);
    openDialog({
      title: 'Eintrag bearbeiten', fields: entryFields, values: e,
      onSave: async v => { Object.assign(e, v, { updatedAt: new Date().toISOString() }); await saveSection(id); render(); },
      onDelete: async () => { d.entries = d.entries.filter(x => x !== e); await saveSection(id); render(); },
    });
  });

  // To-dos
  $('#todo-form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.elements;
    d.todos = d.todos || [];
    d.todos.push({ id: uid(), text: f.text.value.trim(), due: f.due.value, done: false });
    await saveSection(id); render();
    $('#todo-form input[name=text]')?.focus();
  };
  document.querySelectorAll('[data-todo]').forEach(cb => cb.onchange = async () => {
    d.todos.find(x => x.id === cb.dataset.todo).done = cb.checked; await saveSection(id); render();
  });
  document.querySelectorAll('[data-deltodo]').forEach(b => b.onclick = async () => {
    d.todos = d.todos.filter(x => x.id !== b.dataset.deltodo); await saveSection(id); render();
  });
}

// ---------- Ziele & Klima je Ziel ----------
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const REGIONS = ['Norden', 'Zentrum', 'Süden'];
const PRIORITIES = [['favorit', 'Favorit'], ['vielleicht', 'Vielleicht'], ['offen', 'Noch offen'], ['verworfen', 'Verworfen']];
const PRIO_COLOR = { favorit: '#2f9e44', vielleicht: '#e0a100', offen: '#8a8f98', verworfen: '#c8102e' };
const RATE_LABEL = ['eher ungünstig', 'bedingt gut', 'gut'];
const prioLabel = p => (PRIORITIES.find(x => x[0] === p) || PRIORITIES[2])[1];
const destinations = () => state.dest.destinations || [];
const findDest = id => destinations().find(x => x.id === id);
let map = null;
const zieleFilter = { region: '', prio: '' };

async function saveDestinations() {
  await api('destinations', { method: 'PUT', body: state.dest });
  toast('Gespeichert');
}

// Monate (0–11), die der Reisezeitraum berührt
function tripMonths() {
  const { startDate, endDate } = state.trip;
  if (!startDate) return [];
  const s = new Date(startDate), e = new Date(endDate || startDate);
  const out = [];
  for (let d = new Date(s.getFullYear(), s.getMonth(), 1); d <= e && out.length < 12; d.setMonth(d.getMonth() + 1)) out.push(d.getMonth());
  return out;
}

// Bewertung je Monat: 2 = gut, 1 = bedingt, 0 = ungünstig (aus Regen und Temperatur abgeleitet, überschreibbar per climate.rating)
function rating(destId, m) {
  const c = state.dest.climate?.[destId];
  if (!c) return null;
  if (Array.isArray(c.rating) && c.rating[m] != null) return c.rating[m];
  const rain = c.rain?.[m] ?? 0, t = c.tmax?.[m] ?? 25;
  let r = rain < 100 ? 2 : rain < 220 ? 1 : 0;
  if (t < 18 && r === 2) r = 1;
  return r;
}
function tripRating(destId) {
  const ms = tripMonths();
  if (!ms.length || !state.dest.climate?.[destId]) return null;
  return Math.min(...ms.map(m => rating(destId, m)));
}
function tripClimateText(destId) {
  const c = state.dest.climate?.[destId], ms = tripMonths();
  if (!c || !ms.length) return '';
  const avg = arr => Math.round(ms.reduce((a, m) => a + arr[m], 0) / ms.length);
  return `${avg(c.tmax)} °C · ${avg(c.rain)} mm`;
}
const periodLabel = () => state.trip.startDate ? `${state.trip.datesFixed ? '' : 'max. '}${fmtDate(state.trip.startDate)} – ${fmtDate(state.trip.endDate)}` : 'kein Reisezeitraum';

function destFields() {
  return [
    { name: 'name', label: 'Name' },
    { name: 'region', label: 'Region', type: 'select', options: REGIONS, half: true },
    { name: 'priority', label: 'Priorität', type: 'select', options: PRIORITIES, half: true },
    { name: 'lat', label: 'Breitengrad', type: 'number', step: 'any', half: true, hint: 'z. B. aus Google Maps (Rechtsklick)' },
    { name: 'lng', label: 'Längengrad', type: 'number', step: 'any', half: true },
    { name: 'types', label: 'Art', placeholder: 'Stadt, Strand, Natur …', half: true },
    { name: 'days', label: 'Empfohlene Tage', half: true },
    { name: 'description', label: 'Beschreibung', type: 'textarea' },
    { name: 'highlights', label: 'Highlights', type: 'textarea', hint: 'Markdown-Liste: - Punkt' },
    { name: 'climateNote', label: 'Klima-Hinweis', type: 'textarea' },
  ];
}
const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid();

function renderZiele() {
  const s = allSections().find(x => x.id === 'ziele');
  const list = destinations().filter(d => (!zieleFilter.region || d.region === zieleFilter.region) && (!zieleFilter.prio || d.priority === zieleFilter.prio));
  const chip = (key, val, label) => `<button class="chip small ${zieleFilter[key] === val ? 'on' : ''}" data-filter="${key}" data-val="${val}">${label}</button>`;
  const tm = tripMonths();
  let html = `<div class="page-head"><span class="page-icon">${s.icon}</span><div class="grow"><h1>${esc(s.title)}</h1><p>${esc(s.description)}</p></div>
    <button class="primary" id="add-dest">+ Ziel</button></div>
    <div class="card">
      <div class="filters">${chip('region', '', 'Alle Regionen')}${REGIONS.map(r => chip('region', r, r)).join('')}
        <span style="width:12px"></span>${chip('prio', '', 'Alle')}${PRIORITIES.map(([v, l]) => chip('prio', v, l)).join('')}</div>
      <div id="map" class="map"></div>
      <div class="legend" style="margin-top:8px">${PRIORITIES.map(([v, l]) => `<span><i class="prio ${v}"></i>${l}</span>`).join('')}
        <span style="margin-left:auto">Klima-Punkt = Wetter im Reisezeitraum (${periodLabel()})</span></div>
    </div>`;
  for (const r of REGIONS) {
    const ds = list.filter(d => d.region === r);
    if (!ds.length) continue;
    html += `<div class="card"><h2>${r} <span class="muted" style="font-weight:400;font-size:13px">(${ds.length})</span></h2><div class="dest-list">
      ${ds.map(d => {
        const tr = tripRating(d.id), n = (sectionData('ziel-' + d.id).entries || []).length;
        return `<a class="dest ${d.priority}" href="#/ziel/${d.id}">
          <div class="dest-top"><i class="prio ${d.priority}" title="${prioLabel(d.priority)}"></i><strong>${esc(d.name)}</strong>
          ${tr != null ? `<span class="badge rate-${tr}" style="color:#333" title="Reisezeitraum: ${RATE_LABEL[tr]}">${tm.length ? tripClimateText(d.id) : ''}</span>` : ''}</div>
          <small>${esc(d.types || '')}${d.days ? ` · ${esc(d.days)} Tage` : ''}${n ? ` · 📝 ${n}` : ''}</small></a>`;
      }).join('')}</div></div>`;
  }
  if (!list.length) html += '<div class="card empty">Keine Ziele für diesen Filter.</div>';
  return html;
}

function initMap(el, dests, { zoom, center } = {}) {
  if (map) { map.remove(); map = null; }
  if (!window.L) { el.innerHTML = '<div class="empty" style="padding:20px">Karte konnte nicht geladen werden (keine Internetverbindung?).</div>'; return; }
  map = L.map(el, { scrollWheelZoom: true }).setView(center || [16.2, 106.5], zoom || 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  addRailLayers(map);

  // Maximieren-Schalter (Vollbild-Karte; reine Ansicht ohne Eingaben → ESC darf schließen)
  const MaxCtl = L.Control.extend({
    options: { position: 'topright' },
    onAdd() {
      const div = L.DomUtil.create('div', 'leaflet-bar leaflet-control map-max');
      div.innerHTML = '<a role="button" title="Karte maximieren">⛶</a>';
      L.DomEvent.disableClickPropagation(div);
      div.firstChild.onclick = () => toggleMapMax(el, div.firstChild);
      return div;
    },
  });
  map.addControl(new MaxCtl());

  // Verschieben zusätzlich mit gedrückter rechter Maustaste
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('mousedown', e => {
    if (e.button !== 2) return;
    e.preventDefault();
    let x = e.clientX, y = e.clientY;
    el.style.cursor = 'grabbing';
    const move = ev => { map.panBy([x - ev.clientX, y - ev.clientY], { animate: false }); x = ev.clientX; y = ev.clientY; };
    const up = () => { el.style.cursor = ''; document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  const pts = dests.filter(d => d.lat != null && d.lat !== '' && d.lng != null).map(d => [+d.lat, +d.lng]);
  if (!center && pts.length > 1) map.fitBounds(pts, { padding: [25, 25] });
  for (const d of dests) {
    if (d.lat == null || d.lng == null || d.lat === '') continue;
    const tr = tripRating(d.id);
    L.circleMarker([+d.lat, +d.lng], { radius: 9, weight: 2, color: '#fff', fillColor: PRIO_COLOR[d.priority] || PRIO_COLOR.offen, fillOpacity: .95 })
      .addTo(map)
      .bindTooltip(d.name)
      .bindPopup(`<strong>${esc(d.name)}</strong><br>${esc(d.region)} · ${prioLabel(d.priority)}${d.days ? ` · ${esc(d.days)} Tage` : ''}
        ${tr != null ? `<br>Reisezeitraum: ${RATE_LABEL[tr]} (${tripClimateText(d.id)})` : ''}<br><a href="#/ziel/${d.id}">Details öffnen →</a>`);
  }
}

// Bahnhöfe der Nord-Süd-Strecke (Wiedervereinigungsexpress) und wichtiger Nebenstrecken, Koordinaten ca.
const STATIONS = [
  { name: 'Hà Nội', lat: 21.0245, lng: 105.8412, note: 'Hauptbahnhof; Start Nord-Süd-Strecke und Strecken nach Lào Cai und Hải Phòng' },
  { name: 'Lào Cai', lat: 22.4997, lng: 103.9706, note: 'Endpunkt Nachtzug ab Hanoi (ca. 8 h); weiter per Bus nach Sapa (ca. 1 h)' },
  { name: 'Hải Phòng', lat: 20.8560, lng: 106.6870, note: 'Nebenstrecke ab Hanoi; Fähre Richtung Cát Bà' },
  { name: 'Ninh Bình', lat: 20.2556, lng: 105.9750, note: 'Nord-Süd-Strecke, ca. 2–2,5 h ab Hanoi' },
  { name: 'Thanh Hóa', lat: 19.8017, lng: 105.7747, note: 'Nord-Süd-Strecke' },
  { name: 'Vinh', lat: 18.6780, lng: 105.6700, note: 'Nord-Süd-Strecke' },
  { name: 'Đồng Hới', lat: 17.4720, lng: 106.6005, note: 'Nächster Bahnhof für Phong Nha (ca. 1 h Transfer)' },
  { name: 'Huế', lat: 16.4567, lng: 107.5786, note: 'Nord-Süd-Strecke; Heritage-Zug Huế ↔ Đà Nẵng über den Hải-Vân-Pass (HD1–HD4)' },
  { name: 'Đà Nẵng', lat: 16.0717, lng: 108.2094, note: 'Nord-Süd-Strecke; Bahnhof für Hội An (ca. 45 min Transfer); Heritage-Zug nach Huế' },
  { name: 'Tam Kỳ', lat: 15.5700, lng: 108.4800, note: 'Nord-Süd-Strecke' },
  { name: 'Quảng Ngãi', lat: 15.1260, lng: 108.7970, note: 'Nord-Süd-Strecke' },
  { name: 'Diêu Trì (Quy Nhơn)', lat: 13.8028, lng: 109.1427, note: 'Bahnhof für Quy Nhơn (ca. 20 min)' },
  { name: 'Tuy Hòa', lat: 13.0950, lng: 109.2950, note: 'Nord-Süd-Strecke' },
  { name: 'Nha Trang', lat: 12.2483, lng: 109.1830, note: 'Nord-Süd-Strecke, zentral gelegen' },
  { name: 'Tháp Chàm', lat: 11.5830, lng: 108.9450, note: 'Nord-Süd-Strecke (Phan Rang)' },
  { name: 'Bình Thuận / Mương Mán (Mũi Né)', lat: 10.9890, lng: 108.0230, note: 'Bahnhof für Phan Thiết/Mũi Né (ca. 45 min Transfer)' },
  { name: 'Sài Gòn', lat: 10.7823, lng: 106.6772, note: 'Endpunkt Nord-Süd-Strecke (Hanoi–Saigon ca. 30–35 h)' },
  { name: 'Đà Lạt (historisch)', lat: 11.9432, lng: 108.4560, note: 'Nur Touristenbahn nach Trại Mát (7 km), kein Anschluss ans Netz' },
];

// Zuschaltbare Ebenen: Gleisnetz (OpenRailwayMap) und Bahnhöfe; Auswahl bleibt gespeichert
function addRailLayers(m) {
  const rail = L.tileLayer('https://{s}.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', {
    maxZoom: 19, subdomains: 'abc', opacity: .85,
    attribution: 'Bahnstrecken &copy; <a href="https://www.openrailwaymap.org/">OpenRailwayMap</a>',
  });
  const stations = L.layerGroup(STATIONS.map(s =>
    L.circleMarker([s.lat, s.lng], { radius: 5, weight: 2, color: '#1f2a2a', fillColor: '#fff', fillOpacity: 1 })
      .bindTooltip('🚉 ' + s.name)
      .bindPopup(`<strong>🚉 ${esc(s.name)}</strong><br>${esc(s.note)}`)));
  const pref = JSON.parse(localStorage.getItem('railLayers') || '{"rail":true,"stations":true}');
  if (pref.rail) rail.addTo(m);
  if (pref.stations) stations.addTo(m);
  L.control.layers(null, { '🚆 Zugstrecken': rail, '🚉 Bahnhöfe': stations }, { position: 'topright', collapsed: false }).addTo(m);
  const save = () => localStorage.setItem('railLayers', JSON.stringify({ rail: m.hasLayer(rail), stations: m.hasLayer(stations) }));
  m.on('overlayadd overlayremove', save);
}

function toggleMapMax(el, btn) {
  const on = el.classList.toggle('maximized');
  btn.textContent = on ? '✕' : '⛶';
  btn.title = on ? 'Verkleinern (ESC)' : 'Karte maximieren';
  map.invalidateSize();
}
document.addEventListener('keydown', e => {
  const el = document.querySelector('.map.maximized');
  if (e.key === 'Escape' && el && !$('#dialog').open) toggleMapMax(el, el.querySelector('.map-max a'));
});

function bindZiele() {
  const list = destinations().filter(d => (!zieleFilter.region || d.region === zieleFilter.region) && (!zieleFilter.prio || d.priority === zieleFilter.prio));
  initMap($('#map'), list);
  document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { zieleFilter[b.dataset.filter] = b.dataset.val; render(); });
  $('#add-dest').onclick = () => openDialog({
    title: 'Neues Ziel', fields: destFields(), values: { priority: 'offen', region: 'Norden' },
    onSave: async v => {
      let id = slug(v.name);
      while (findDest(id)) id += '-2';
      destinations().push({ id, ...v, lat: v.lat === '' ? null : +v.lat, lng: v.lng === '' ? null : +v.lng });
      await saveDestinations(); location.hash = '#/ziel/' + id;
    },
  });
}

function renderClimateChart(destId) {
  const c = state.dest.climate?.[destId];
  if (!c) return '<div class="empty">Keine Klimadaten hinterlegt.</div>';
  const tm = tripMonths(), maxRain = Math.max(...c.rain, 1);
  return `<div class="climate-bars">${MONTHS.map((m, i) => `<div class="col rate-${rating(destId, i)} ${tm.includes(i) ? 'trip' : ''}" title="${m}: ${c.tmax[i]} °C max · ${c.rain[i]} mm · ${RATE_LABEL[rating(destId, i)]}">
      <span class="t">${c.tmax[i]}°</span><div class="bar" style="height:${Math.max(2, c.rain[i] / maxRain * 90)}px"></div><span>${m}</span></div>`).join('')}</div>
    <div class="legend" style="margin-top:8px"><span>Zahl = Ø Tageshöchsttemperatur</span><span>Balken = Niederschlag (mm)</span>
      <span><i class="prio" style="background:#c9ecd6"></i>gut</span><span><i class="prio" style="background:#fbe8b7"></i>bedingt</span><span><i class="prio" style="background:#f6c9cf"></i>ungünstig</span>
      ${tm.length ? '<span>Umrandet = Reisezeitraum</span>' : ''}</div>`;
}

function renderZiel(id) {
  const d = findDest(id);
  if (!d) return '<div class="card empty">Ziel nicht gefunden.</div>';
  const tr = tripRating(id);
  let html = `<p style="margin:0 0 8px"><a href="#/s/ziele">← Ziele & Karte</a></p>
    <div class="page-head"><span class="page-icon">📍</span><div class="grow"><h1>${esc(d.name)}</h1>
      <p>${esc(d.region)} · ${esc(d.types || '')}${d.days ? ` · empfohlen ${esc(d.days)} Tage` : ''}</p></div>
      <select class="status" id="dest-prio">${PRIORITIES.map(([v, l]) => `<option value="${v}" ${v === d.priority ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button id="edit-dest">Bearbeiten</button></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
      <div class="card"><h2>ℹ️ Überblick</h2><div class="md">${md(d.description)}</div>
        ${d.highlights ? `<h2 style="margin-top:14px">⭐ Highlights</h2><div class="md">${md(d.highlights)}</div>` : ''}</div>
      <div class="card"><h2>🗺️ Lage</h2><div id="map" class="map small"></div></div>
    </div>
    <div class="card"><h2>🌦️ Klima<span class="spacer"></span><a href="#/s/klima" style="font-size:13px;font-weight:400">zum Klima-Bereich →</a></h2>
      ${tr != null ? `<p><span class="badge rate-${tr}" style="color:#333">Reisezeitraum (${periodLabel()}): ${RATE_LABEL[tr]} · ${tripClimateText(id)}</span></p>` : ''}
      ${d.climateNote ? `<div class="md">${md(d.climateNote)}</div>` : ''}
      ${renderClimateChart(id)}</div>`;
  html += renderEntriesAndTodos(sectionData('ziel-' + id), '📝 Hinweise & Notizen');
  return html;
}

function bindZiel(id) {
  const d = findDest(id);
  if (!d) return;
  if (d.lat != null) initMap($('#map'), [d], { center: [+d.lat, +d.lng], zoom: 9 });
  $('#dest-prio').onchange = async e => { d.priority = e.target.value; await saveDestinations(); };
  $('#edit-dest').onclick = () => openDialog({
    title: 'Ziel bearbeiten', fields: destFields(), values: d,
    onSave: async v => { Object.assign(d, v, { lat: v.lat === '' ? null : +v.lat, lng: v.lng === '' ? null : +v.lng }); await saveDestinations(); render(); },
    onDelete: async () => { state.dest.destinations = destinations().filter(x => x !== d); await saveDestinations(); location.hash = '#/s/ziele'; },
  });
  bindEntriesAndTodos('ziel-' + id);
}

// Klima-Matrix im Klima-Bereich: alle Ziele × Monate, Reisezeitraum hervorgehoben
function renderClimateMatrix() {
  const tm = tripMonths();
  let rows = '';
  for (const r of REGIONS) {
    const ds = destinations().filter(d => d.region === r && d.priority !== 'verworfen' && state.dest.climate?.[d.id]);
    if (!ds.length) continue;
    rows += `<tr class="region"><td colspan="14">${r}</td></tr>`;
    rows += ds.map(d => {
      const c = state.dest.climate[d.id], tr = tripRating(d.id);
      return `<tr><td class="name"><i class="prio ${d.priority}"></i> <a href="#/ziel/${d.id}">${esc(d.name)}</a></td>
        ${MONTHS.map((m, i) => `<td class="rate-${rating(d.id, i)} ${tm.includes(i) ? 'trip' : ''}" title="${esc(d.name)} ${m}: ${c.tmax[i]} °C · ${c.rain[i]} mm">${c.tmax[i]}°</td>`).join('')}
        <td class="period ${tr != null ? 'rate-' + tr : ''}">${tr != null ? tripClimateText(d.id) : '–'}</td></tr>`;
    }).join('');
  }
  return `<div class="card"><h2>🗺️ Klima je Ziel<span class="spacer"></span><span class="muted" style="font-weight:400;font-size:13px">Reisezeitraum: ${periodLabel()} · <a href="#/eckdaten">ändern</a></span></h2>
    <div style="overflow-x:auto"><table class="climate"><thead><tr><th></th>${MONTHS.map((m, i) => `<th class="${tm.includes(i) ? 'trip' : ''}">${m}</th>`).join('')}<th>Im Zeitraum</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <div class="legend" style="margin-top:8px"><span>Zahl = Ø Tageshöchsttemperatur, Tooltip mit Niederschlag</span>
      <span><i class="prio" style="background:#c9ecd6"></i>gut</span><span><i class="prio" style="background:#fbe8b7"></i>bedingt</span><span><i class="prio" style="background:#f6c9cf"></i>ungünstig</span>
      <span>Bewertung aus Regenmenge/Temperatur abgeleitet · verworfene Ziele ausgeblendet</span></div></div>`;
}

function renderSearch(q) {
  const needle = q.toLowerCase();
  const mark = s => esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`);
  const hits = [];
  for (const s of allSections()) {
    const d = sectionData(s.id);
    if ((d.summary || '').toLowerCase().includes(needle)) hits.push({ s, title: 'Zusammenfassung', text: d.summary });
    for (const e of d.entries || []) {
      const hay = [e.title, e.body, e.tags, e.source].join(' ');
      if (hay.toLowerCase().includes(needle)) hits.push({ s, title: e.title, text: e.body || '' });
    }
    for (const t of d.todos || []) if (t.text.toLowerCase().includes(needle)) hits.push({ s, title: 'To-do', text: t.text });
  }
  for (const d of destinations()) {
    const hay = [d.name, d.description, d.highlights, d.climateNote, d.types].join(' ');
    const s = { id: '', title: 'Ziele', icon: '📍' };
    if (hay.toLowerCase().includes(needle)) hits.push({ s, href: '#/ziel/' + d.id, title: d.name, text: [d.description, d.highlights].join(' ') });
    for (const e of sectionData('ziel-' + d.id).entries || []) {
      if ([e.title, e.body, e.tags].join(' ').toLowerCase().includes(needle)) hits.push({ s, href: '#/ziel/' + d.id, title: `${d.name} › ${e.title}`, text: e.body || '' });
    }
  }
  const snippet = t => { const i = t.toLowerCase().indexOf(needle); return i < 0 ? t.slice(0, 140) : (i > 60 ? '…' : '') + t.slice(Math.max(0, i - 60), i + 100) + '…'; };
  return `<div class="page-head"><span class="page-icon">🔎</span><div class="grow"><h1>Suche: „${esc(q)}"</h1><p>${hits.length} Treffer</p></div></div>
    <div class="card">${hits.length ? hits.map(h => `<div class="search-hit"><a href="${h.href || '#/s/' + h.s.id}">${h.s.icon} ${esc(h.s.title)} › ${mark(h.title)}</a><div class="muted" style="font-size:13px">${mark(snippet(h.text))}</div></div>`).join('') : '<div class="empty">Nichts gefunden.</div>'}</div>`;
}

// ---------- Router ----------
function render() {
  renderPage();
  updateChatContext();
}
function renderPage() {
  const route = location.hash.replace(/^#\/?/, '');
  const q = $('#search').value.trim();
  renderNav();
  const main = $('#main');
  if (q) { main.innerHTML = renderSearch(q); return; }
  if (route === 'eckdaten') { main.innerHTML = renderTrip(); bindTrip(); }
  else if (route === 's/ziele') { main.innerHTML = renderZiele(); bindZiele(); }
  else if (route.startsWith('ziel/')) { const id = route.slice(5); main.innerHTML = renderZiel(id); bindZiel(id); }
  else if (route.startsWith('s/')) { const id = route.slice(2); main.innerHTML = renderSection(id); if (allSections().some(s => s.id === id)) bindSection(id); }
  else {
    main.innerHTML = renderDashboard();
    const pb = $('#publish');
    if (pb) pb.onclick = async () => {
      pb.disabled = true; pb.textContent = '⏳ Veröffentliche …';
      try {
        const r = await api('publish', { method: 'POST' });
        toast(r.uploaded?.length ? `Online aktualisiert (${r.uploaded.length} Dateien)` : 'Online-Fassung war schon aktuell');
        if (r.url) pb.insertAdjacentHTML('afterend', ` <a href="${r.url}" target="_blank" style="color:#fff">${r.url}</a>`);
      } catch (e) { alert(e.message); }
      pb.disabled = false; pb.textContent = '📤 Online-Fassung aktualisieren';
    };
  }
}

// ---------- KI-Chat (rechte Seitenleiste) ----------
// Läuft über den Server (`claude -p` mit lokaler Claude-Code-Anmeldung, ohne API).
// Jede Nachricht trägt den Kontext der gerade geöffneten Seite mit.
const chat = JSON.parse(localStorage.getItem('chat') || 'null') || { session: null, messages: [] };
let chatAbort = null;
// Zuletzt im Hauptbereich markierter Text (geht beim Klick ins Eingabefeld sonst verloren)
let lastSelection = '';
document.addEventListener('selectionchange', () => {
  const s = window.getSelection();
  if (s && s.anchorNode && $('#main').contains(s.anchorNode)) {
    lastSelection = String(s).trim();
    updateChatContext();
  }
});
const saveChat = () => localStorage.setItem('chat', JSON.stringify({ session: chat.session, messages: chat.messages.slice(-60) }));
const cut = (s, n = 30000) => s.length > n ? s.slice(0, n) + '\n… (gekürzt)' : s;

function pageContext() {
  const route = location.hash.replace(/^#\/?/, '');
  const q = $('#search').value.trim();
  const trip = `Reise-Eckdaten: ${JSON.stringify(state.trip)}`;
  if (q) return { label: `Suche „${q}“`, text: `Seite: Suchergebnisse für „${q}“.\n${trip}` };
  if (route === 'eckdaten') return { label: 'Reise-Eckdaten', text: `Seite: Reise-Eckdaten (Datei data/trip.json).\n${trip}` };
  if (route === 's/ziele') {
    const list = destinations().map(d => ({ id: d.id, name: d.name, region: d.region, prioritaet: d.priority, tage: d.days, art: d.types, klimaImReisezeitraum: tripRating(d.id) != null ? `${RATE_LABEL[tripRating(d.id)]} (${tripClimateText(d.id)})` : null }));
    return { label: 'Ziele & Karte', text: `Seite: Ziele & Karte (Datei data/destinations.json, Hinweise je Ziel in data/content/ziel-<id>.json). Filter: ${JSON.stringify(zieleFilter)}.\n${trip}\nZiele: ${JSON.stringify(list)}` };
  }
  if (route.startsWith('ziel/')) {
    const id = route.slice(5), d = findDest(id);
    if (!d) return { label: 'Ziel', text: trip };
    return { label: `Ziel: ${d.name}`, text: `Seite: Detailseite des Ziels „${d.name}“ (Stammdaten in data/destinations.json, Hinweise in data/content/ziel-${id}.json).\n${trip}\nKlima im Reisezeitraum: ${tripRating(id) != null ? RATE_LABEL[tripRating(id)] + ', ' + tripClimateText(id) : 'unbekannt'}\nZiel: ${JSON.stringify(d)}\nKlima je Monat (tmax °C, Regen mm): ${JSON.stringify(state.dest.climate?.[id] || null)}\nHinweise & To-dos: ${JSON.stringify(sectionData('ziel-' + id))}` };
  }
  if (route.startsWith('s/')) {
    const id = route.slice(2), s = allSections().find(x => x.id === id);
    if (!s) return { label: 'Bereich', text: trip };
    let extra = '';
    if ((s.features || []).includes('climate-matrix')) extra = `\nKlima je Ziel (tmax °C, Regen mm je Monat): ${JSON.stringify(Object.fromEntries(destinations().map(d => [d.name, state.dest.climate?.[d.id]])))}`;
    return { label: `Bereich: ${s.title}`, text: `Seite: Bereich „${s.title}“ (${s.description}) – Datei data/content/${id}.json.\n${trip}\nInhalt: ${JSON.stringify(sectionData(id))}${extra}` };
  }
  const overview = allSections().filter(s => !s.view).map(s => ({ bereich: s.title, status: sectionData(s.id).status, eintraege: (sectionData(s.id).entries || []).length, offeneTodos: (sectionData(s.id).todos || []).filter(t => !t.done).map(t => t.text) }));
  return { label: 'Übersicht', text: `Seite: Übersicht/Dashboard.\n${trip}\nStand der Bereiche: ${JSON.stringify(overview)}\nZiele mit Priorität: ${JSON.stringify(destinations().filter(d => d.priority !== 'offen').map(d => [d.name, d.priority]))}` };
}

function buildPrompt(question, useCtx, files = []) {
  const parts = [];
  if (!chat.session) parts.push(
    'Du bist der KI-Assistent im Vietnam-Reiseplaner (lokale Web-App in diesem Ordner, siehe CLAUDE.md). ' +
    'Antworte auf Deutsch, knapp, konkret und gut strukturiert (Markdown). ' +
    'Du kannst die Projektdateien (data/…) lesen und im Web recherchieren. Dateien schreibst du nie selbst – Änderungen schlägst du über einen aenderung-Block vor (siehe Regeln). ' +
    'Mit jeder Frage bekommst du den Kontext der Seite, die der Nutzer gerade offen hat. Beziehe „hier“, „das“, „dieses Ziel“ usw. immer auf diesen Kontext.');
  parts.push(changeRules());
  if (useCtx) {
    const c = pageContext();
    const sel = lastSelection;
    parts.push(`<seitenkontext>\n${cut(c.text)}${sel ? `\nVom Nutzer markierter Text: „${cut(sel, 3000)}“` : ''}\n</seitenkontext>`);
  }
  if (files.length) parts.push(`<anhaenge>\nDer Nutzer hat diese Dateien angehängt – lies sie mit dem Read-Werkzeug (Bilder/Screenshots und PDFs kann Read anzeigen) und beziehe sie in die Antwort ein:\n${files.map(f => `- ${f.pfad} (${f.name})`).join('\n')}\n</anhaenge>`);
  parts.push(`Frage: ${question}`);
  return parts.join('\n\n');
}

function chatSuggestions() {
  const route = location.hash.replace(/^#\/?/, '');
  if (route.startsWith('ziel/')) { const d = findDest(route.slice(5)); return d ? [`Lohnt sich ${d.name} in unserem Reisezeitraum?`, `Wie komme ich am besten nach ${d.name} und weiter?`, `Was sind Geheimtipps für ${d.name}?`] : []; }
  if (route === 's/ziele') return ['Schlag mir eine Route für unseren Zeitraum vor', 'Welche Ziele passen klimatisch am besten?', 'Welche Ziele kann man gut kombinieren?'];
  if (route.startsWith('s/')) return ['Fasse diese Seite kurz zusammen', 'Was fehlt hier noch?', 'Welche To-dos ergeben sich daraus?'];
  return ['Wo stehen wir mit der Planung?', 'Was sollte ich als Nächstes erledigen?'];
}

function renderChat() {
  const log = $('#chat-log');
  if (!chat.messages.length) {
    log.innerHTML = `<div class="chat-empty">Frag mich etwas zur aktuellen Seite. Ich sehe, was du gerade offen hast, und kann Dateien lesen und im Web recherchieren.
      ${chatSuggestions().map(s => `<button class="small" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    log.querySelectorAll('[data-suggest]').forEach(b => b.onclick = () => sendChat(b.dataset.suggest));
    return;
  }
  log.innerHTML = chat.messages.map((m, mi) => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.text)}${m.files?.length ? `<div class="files">${m.files.map(fileLink).join('')}</div>` : ''}${m.ctx ? `<span class="ctx">📎 ${esc(m.ctx)}</span>` : ''}</div>`;
    const props = m.pending || m.error ? [] : parseProposals(m.text);
    const text = m.text.replace(PROPOSAL_RE, '').replace(/```aenderung[\s\S]*$/, '').trim();
    return `<div class="msg ${m.error ? 'err' : 'ai'}">${m.steps?.length ? `<div class="steps">${m.steps.slice(-4).map(s => `<div>${esc(s)}</div>`).join('')}</div>` : ''}
        ${text ? `<div class="md">${md(text)}</div>` : (m.pending ? '<div class="typing">denkt nach …</div>' : '')}
        ${props.map((p, pi) => renderProposal(p, m.decided?.[pi], mi, pi)).join('')}</div>`;
  }).join('');
  log.querySelectorAll('[data-apply]').forEach(b => b.onclick = () => decideProposal(+b.dataset.msg, +b.dataset.prop, b.dataset.apply === '1'));
  log.scrollTop = log.scrollHeight;
}

// ---------- Änderungsvorschläge der KI (werden erst nach Bestätigung übernommen) ----------
const PROPOSAL_RE = /```aenderung\s*([\s\S]*?)```/g;
const DEST_KEYS = ['name', 'region', 'priority', 'types', 'days', 'description', 'highlights', 'climateNote', 'lat', 'lng'];
const TRIP_KEYS = ['title', 'startDate', 'endDate', 'datesFixed', 'travelers', 'budgetTotal', 'notes'];
const SECTION_KEYS = ['status', 'summary', 'entries', 'todos', 'items'];

function changeRules() {
  const ids = allSections().filter(s => !s.view).map(s => s.id).join(', ');
  return `<regeln-fuer-aenderungen>
Wenn der Nutzer etwas festhalten, eintragen, ändern oder abhaken möchte (oder er einem Vorschlag von dir zustimmt), hänge am Ende deiner Antwort GENAU EINEN Codeblock mit der Sprache "aenderung" an. Die App zeigt ihn als Vorschlag mit „Übernehmen“-Knopf, erst nach dem Klick wird gespeichert. Fordere den Nutzer nie auf, Dateien selbst zu bearbeiten.
Format (nur geänderte Felder angeben, bestehende Einträge nicht wiederholen):
{"beschreibung":"kurz, was geändert wird","aenderungen":[
 {"ziel":"bereich","id":"<Bereichs-ID oder ziel-<Ziel-ID> für Hinweise eines Ziels>","setzen":{"status":"offen|in-arbeit|erledigt","summary":"<Markdown>"},"eintraegeHinzufuegen":[{"title":"","body":"<Markdown>","source":"<URL>","tags":"a, b"}],"todosHinzufuegen":[{"text":"","due":"JJJJ-MM-TT"}],"todosErledigt":["<todo-id>"]},
 {"ziel":"reiseziel","id":"<Ziel-ID>","setzen":{"priority":"favorit|vielleicht|offen|verworfen","description":"","highlights":"","climateNote":"","days":"","types":""}},
 {"ziel":"eckdaten","setzen":{"startDate":"JJJJ-MM-TT","endDate":"JJJJ-MM-TT","datesFixed":false,"travelers":"","budgetTotal":"","notes":""}}]}
Bereichs-IDs: ${ids}. Ziel-IDs: ${destinations().map(d => d.id).join(', ')}.
</regeln-fuer-aenderungen>`;
}

function parseProposals(text) {
  const out = [];
  for (const m of String(text || '').matchAll(PROPOSAL_RE)) {
    try { const p = JSON.parse(m[1]); if (Array.isArray(p.aenderungen)) out.push(p); } catch { out.push({ invalid: true }); }
  }
  return out;
}

function describeChange(c) {
  const lines = [];
  const s = c.setzen || {};
  if (c.ziel === 'bereich') {
    const sec = allSections().find(x => x.id === c.id), dest = c.id?.startsWith('ziel-') && findDest(c.id.slice(5));
    const name = sec ? sec.title : dest ? `Hinweise ${dest.name}` : `unbekannter Bereich „${c.id}“`;
    if (s.status) lines.push(`Status → ${statusLabel(s.status)}`);
    if (s.summary != null) lines.push('Zusammenfassung ersetzen');
    if (s.entries) lines.push(`alle Einträge ersetzen (${s.entries.length})`);
    if (s.todos) lines.push(`alle To-dos ersetzen (${s.todos.length})`);
    for (const e of c.eintraegeHinzufuegen || []) lines.push(`+ Eintrag „${e.title}“`);
    for (const t of c.todosHinzufuegen || []) lines.push(`+ To-do „${t.text}“${t.due ? ` (bis ${fmtDate(t.due)})` : ''}`);
    for (const id of c.todosErledigt || []) lines.push(`✓ To-do „${(sectionData(c.id).todos || []).find(t => t.id === id)?.text || id}“ erledigt`);
    return { title: name, lines };
  }
  if (c.ziel === 'reiseziel') {
    const d = findDest(c.id);
    for (const k of Object.keys(s).filter(k => DEST_KEYS.includes(k))) lines.push(k === 'priority' ? `Priorität → ${prioLabel(s[k])}` : `${k} ändern`);
    return { title: d ? `Ziel ${d.name}` : `Neues Ziel „${s.name || c.id}“`, lines };
  }
  if (c.ziel === 'eckdaten') {
    for (const k of Object.keys(s).filter(k => TRIP_KEYS.includes(k))) lines.push(`${k} → ${typeof s[k] === 'string' && s[k].length < 40 ? s[k] : '…'}`);
    return { title: 'Reise-Eckdaten', lines };
  }
  return { title: `Unbekanntes Ziel „${c.ziel}“`, lines: ['wird ignoriert'] };
}

function renderProposal(p, decided, mi, pi) {
  if (p.invalid) return '<div class="proposal"><em>Änderungsvorschlag konnte nicht gelesen werden.</em></div>';
  const items = p.aenderungen.map(describeChange);
  return `<div class="proposal ${decided || ''}">
    <div class="proposal-head">✏️ Änderungsvorschlag${p.beschreibung ? `: ${esc(p.beschreibung)}` : ''}</div>
    ${items.map(i => `<div class="proposal-item"><strong>${esc(i.title)}</strong><ul>${i.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>`).join('')}
    ${decided === 'applied' ? '<div class="proposal-state">✔ Übernommen</div>'
      : decided === 'discarded' ? '<div class="proposal-state">✕ Verworfen</div>'
      : `<div class="chat-actions"><span class="spacer"></span><button class="small" data-apply="0" data-msg="${mi}" data-prop="${pi}">Verwerfen</button><button class="small primary" data-apply="1" data-msg="${mi}" data-prop="${pi}">Übernehmen</button></div>`}
  </div>`;
}

const now = () => new Date().toISOString();
const normEntry = e => ({ id: e.id || uid(), title: String(e.title || 'Ohne Titel'), body: String(e.body || ''), source: String(e.source || ''),
  tags: Array.isArray(e.tags) ? e.tags.join(', ') : String(e.tags || ''), status: e.status || '', updatedAt: now() });
const normTodo = t => ({ id: t.id || uid(), text: String(t.text || ''), due: t.due || '', done: !!t.done });

async function applyChange(c) {
  const s = c.setzen || {};
  if (c.ziel === 'bereich') {
    const ok = allSections().some(x => x.id === c.id && !x.view) || (c.id?.startsWith('ziel-') && findDest(c.id.slice(5)));
    if (!ok) throw new Error(`Unbekannter Bereich „${c.id}“`);
    const d = sectionData(c.id);
    for (const k of SECTION_KEYS) if (k in s) d[k] = k === 'entries' ? s[k].map(normEntry) : k === 'todos' ? s[k].map(normTodo) : s[k];
    d.entries = d.entries || []; d.todos = d.todos || [];
    for (const e of c.eintraegeHinzufuegen || []) {
      const ne = normEntry(e), i = d.entries.findIndex(x => x.id === ne.id);
      if (i >= 0) d.entries[i] = ne; else d.entries.push(ne);
    }
    for (const t of c.todosHinzufuegen || []) d.todos.push(normTodo(t));
    for (const id of c.todosErledigt || []) { const t = d.todos.find(x => x.id === id); if (t) t.done = true; }
    await saveSection(c.id);
  } else if (c.ziel === 'reiseziel') {
    let d = findDest(c.id);
    if (!d) {
      if (!s.name) throw new Error(`Unbekanntes Ziel „${c.id}“`);
      d = { id: c.id || slug(s.name), priority: 'offen', region: 'Norden' };
      destinations().push(d);
    }
    for (const k of DEST_KEYS) if (k in s) d[k] = (k === 'lat' || k === 'lng') ? +s[k] : s[k];
    await saveDestinations();
  } else if (c.ziel === 'eckdaten') {
    for (const k of TRIP_KEYS) if (k in s) state.trip[k] = s[k];
    await api('trip', { method: 'PUT', body: state.trip });
  } else throw new Error(`Unbekanntes Ziel „${c.ziel}“`);
}

async function decideProposal(mi, pi, apply) {
  const m = chat.messages[mi], p = parseProposals(m.text)[pi];
  if (!p || m.decided?.[pi]) return;
  if (apply) {
    try { for (const c of p.aenderungen) await applyChange(c); }
    catch (e) { alert('Übernehmen fehlgeschlagen: ' + e.message); return; }
    toast('Änderung übernommen');
  }
  m.decided = { ...(m.decided || {}), [pi]: apply ? 'applied' : 'discarded' };
  saveChat();
  render(); renderChat();
}

function updateChatContext() {
  const c = pageContext();
  $('#chat-context').textContent = `📎 Kontext: ${c.label}${lastSelection ? ` + markierter Text (${lastSelection.length} Zeichen)` : ''}`;
  $('#chat-context').style.opacity = $('#chat-usectx').checked ? 1 : .4;
  if (!chat.messages.length) renderChat();
}

// ---------- Anhänge (Dateien / Screenshots) ----------
let attachments = []; // { name, datei, pfad, bild, loading }
function isImg(n) { return /\.(png|jpe?g|gif|webp)$/i.test(n); }
function fileUrl(d) { return '/api/anhaenge/' + encodeURIComponent(d); }
function fileLink(f) { return isImg(f.datei) ? `<a href="${fileUrl(f.datei)}" target="_blank" title="${esc(f.name)}"><img src="${fileUrl(f.datei)}" alt="${esc(f.name)}"></a>` : `<a href="${fileUrl(f.datei)}" target="_blank">📄 ${esc(f.name)}</a>`; }

function renderAttachments() {
  const box = $('#chat-attach');
  box.hidden = !attachments.length;
  box.innerHTML = attachments.map((a, i) => `<span class="chip-file${a.loading ? ' loading' : ''}" title="${esc(a.name)}">
    ${a.datei && isImg(a.datei) ? `<img src="${fileUrl(a.datei)}" alt="">` : '📄'}<span>${esc(a.name)}</span>
    <button type="button" data-rm="${i}" title="Anhang entfernen">✕</button></span>`).join('');
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { attachments.splice(+b.dataset.rm, 1); renderAttachments(); });
}

async function addFiles(list) {
  for (const f of list) {
    let name = f.name || 'datei';
    if (!f.name || /^image\.(png|jpe?g)$/i.test(f.name)) name = `screenshot-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
    const a = { name, loading: true };
    attachments.push(a); renderAttachments();
    try {
      const res = await fetch('/api/anhaenge', { method: 'POST', headers: { 'X-Dateiname': encodeURIComponent(name), 'Content-Type': 'application/octet-stream' }, body: f });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || res.status);
      Object.assign(a, j, { loading: false });
    } catch (e) {
      attachments.splice(attachments.indexOf(a), 1);
      alert(`„${name}“ konnte nicht angehängt werden: ${e.message}`);
    }
    renderAttachments();
  }
}

async function sendChat(question) {
  question = question.trim();
  if (attachments.some(a => a.loading)) return alert('Anhänge werden noch hochgeladen …');
  const files = attachments.map(({ name, datei, pfad }) => ({ name, datei, pfad }));
  if (!question && files.length) question = 'Sieh dir den Anhang an.';
  if (!question || chatAbort) return;
  const useCtx = $('#chat-usectx').checked;
  attachments = []; renderAttachments();
  chat.messages.push({ role: 'user', text: question, files, ctx: useCtx ? pageContext().label + (lastSelection ? ' + Markierung' : '') : '' });
  const ai = { role: 'ai', text: '', steps: [], pending: true };
  chat.messages.push(ai);
  renderChat();
  $('#chat-input').value = '';
  $('#chat-send').hidden = true; $('#chat-stop').hidden = false;
  chatAbort = new AbortController();
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: chatAbort.signal,
      body: JSON.stringify({ text: buildPrompt(question, useCtx, files), session: chat.session }),
    });
    if (!res.ok || !res.body) throw new Error('Server-Fehler ' + res.status);
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^data: /, ''); buf = buf.slice(i + 2);
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'session') chat.session = ev.id;
        else if (ev.type === 'tool') ai.steps.push(ev.text);
        else if (ev.type === 'text') ai.text = ev.text;
        else if (ev.type === 'done') { ai.text = ev.text || ai.text; if (ev.session) chat.session = ev.session; }
        else if (ev.type === 'error') { ai.text = ev.text; ai.error = true; }
        renderChat();
      }
    }
  } catch (e) {
    ai.text = e.name === 'AbortError' ? 'Abgebrochen.' : 'Fehler: ' + e.message;
    ai.error = true;
  }
  ai.pending = false;
  if (!ai.text) { ai.text = 'Keine Antwort erhalten.'; ai.error = true; }
  chatAbort = null;
  $('#chat-send').hidden = false; $('#chat-stop').hidden = true;
  saveChat(); renderChat();
}

$('#chat-form').onsubmit = e => { e.preventDefault(); sendChat($('#chat-input').value); };
$('#chat-input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(e.target.value); } });
$('#chat-stop').onclick = () => chatAbort?.abort();
$('#chat-file').onclick = () => $('#chat-file-input').click();
$('#chat-file-input').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
$('#chat-input').addEventListener('paste', e => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
const chatForm = $('#chat-form');
chatForm.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); chatForm.classList.add('drop'); } });
chatForm.addEventListener('dragleave', e => { if (!chatForm.contains(e.relatedTarget)) chatForm.classList.remove('drop'); });
chatForm.addEventListener('drop', e => { chatForm.classList.remove('drop'); if (e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
$('#chat-usectx').onchange = updateChatContext;
$('#chat-new').onclick = () => {
  if (chat.messages.length && !confirm('Neues Gespräch beginnen? Der bisherige Verlauf wird geleert.')) return;
  chatAbort?.abort(); chat.session = null; chat.messages = []; saveChat(); renderChat();
};
function applyChat(closed) {
  document.body.classList.toggle('chat-closed', closed);
  localStorage.setItem('chatClosed', closed ? '1' : '');
  $('#chat-toggle').title = closed ? 'KI-Chat öffnen' : 'KI-Chat einklappen';
  setTimeout(() => map?.invalidateSize(), 50);
  if (!closed) $('#chat-input').focus();
}
applyChat(!!localStorage.getItem('chatClosed'));
$('#chat-toggle').onclick = () => applyChat(!document.body.classList.contains('chat-closed'));

// Seitenleiste ein-/ausklappen (Zustand bleibt gespeichert)
function applySidebar(collapsed) {
  document.body.classList.toggle('collapsed', collapsed);
  $('#sidebar-toggle').textContent = collapsed ? '»' : '«';
  localStorage.setItem('sidebarCollapsed', collapsed ? '1' : '');
  setTimeout(() => map?.invalidateSize(), 50);
}
applySidebar(!!localStorage.getItem('sidebarCollapsed'));
$('#sidebar-toggle').onclick = () => applySidebar(!document.body.classList.contains('collapsed'));

window.addEventListener('hashchange', () => { $('#search').value = ''; lastSelection = ''; render(); window.scrollTo(0, 0); });
$('#search').addEventListener('input', render);

(async function init() {
  const [structure, trip, sections, dest] = await Promise.all([api('structure'), api('trip'), api('sections'), api('destinations')]);
  Object.assign(state, { structure, trip, sections, dest });
  if (STATIC) {
    document.body.classList.add('static', 'chat-closed');
    document.querySelector('.brand').insertAdjacentHTML('afterend',
      `<div class="static-note">👁️ Lesemodus · Stand ${new Date(staticData.stand).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</div>`);
  }
  render();
})().catch(e => { $('#main').innerHTML = `<div class="card">Fehler beim Laden: ${esc(e.message)}</div>`; });
