// v1.8.0 — page de test (/test/) : menu « Paramètres » de mise à jour des délégataires.
// 1. Liste des délégataires (feuille Google, déjà lue par le pont).
// 2. Pour un délégataire : importer un document (PDF ou texte) → analyse : marges, dates et présence des informations
//    recherchées, proposées avec l'extrait et la page — rien n'est appliqué sans clic ; ou lecteur PDF + saisie manuelle.
// 3. Chaque bascule Oui / Non (ou champ texte) met à jour le site tout de suite (fiche ouverte réaffichée).
// 4. « Envoyer à la feuille » : écriture par le pont avec la clé d'écriture (distincte de la clé de lecture), contrôle
//    de l'ancienne valeur côté serveur (conflit si la feuille a changé), journal dans l'onglet JOURNAL_SITE.
import { bridgeRequest } from './bridge.js?v=1.8.0';

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const SHEETJS = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
const ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt';
const where = (d, n) => d?.kind === 'excel' ? `feuille « ${d.sheets[n - 1]?.name || n} »` : `p. ${n}`;
const $ = id => document.getElementById(id);
const STOP = new Set('de des du la le les un une et ou a au aux en dans sur par pour avec est sont the of l d qu que qui ce cet cette ses son sa leur leurs pas non oui exige exigee accepte acceptes dont lors si ne plus moins tout tous toute toutes y'.split(' '));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');
const NEG = /\b(ne|n)\b[^.;]{0,40}\b(pas|aucun|aucune|jamais|plus)\b|\baucune?\b|\bsans\b|\bnon (exige|requis|obligatoire|retenu|applicable)|\bexclue?s?\b|\bpas de\b/;

let api, T = { sel: -1, pending: new Map(), doc: null, mode: 'auto', writeKey: '' };

export function initSettings(a) {
  api = a;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'data view-toggle set-btn'; btn.id = 'setBtn'; btn.textContent = 'Paramètres';
  btn.title = 'Mise à jour des informations des délégataires (page de test)';
  document.querySelector('.bar').appendChild(btn);
  const dlg = document.createElement('dialog');
  dlg.id = 'setDlg'; dlg.className = 'set'; dlg.setAttribute('aria-label', 'Paramètres : mise à jour des délégataires');
  document.body.appendChild(dlg);
  btn.onclick = () => { draw(); dlg.showModal(); };
  dlg.addEventListener('click', onClick); dlg.addEventListener('input', onInput); dlg.addEventListener('change', onChange);
  // zone de dépôt : glisser un fichier sur la zone (ou n'importe où dans la fenêtre quand un délégataire est choisi)
  dlg.addEventListener('dragover', e => { if (T.sel < 0 || ![...(e.dataTransfer?.types || [])].includes('Files')) return; e.preventDefault(); dlg.querySelector('[data-drop]')?.classList.add('over'); });
  dlg.addEventListener('dragleave', e => { if (!dlg.contains(e.relatedTarget)) dlg.querySelector('[data-drop]')?.classList.remove('over'); });
  dlg.addEventListener('drop', e => { const f = e.dataTransfer?.files?.[0]; if (T.sel < 0 || !f) return; e.preventDefault(); loadDoc(f); });
  window.addEventListener('pierre:sheet', () => { if (dlg.open) draw(); });
  window.addEventListener('beforeunload', e => { if (T.pending.size) { e.preventDefault(); e.returnValue = ''; } });
}

const sheet = () => api.S.sheet;
const name = ri => String(sheet()?.rows[ri]?.[0] ?? '').trim();
// Colonnes modifiables : celles affichées sur le site, hors nom (A) et colonnes de liens.
function fields() {
  const sh = sheet(); if (!sh) return [];
  return sh.headers.map((h, i) => ({ h: h || `Colonne ${i + 1}`, i })).filter(f => api.shownColumn(f.h, f.i) && !sh.rows.some(r => api.cellLinks(r, f.i).length))
    .map(f => { const vals = sh.rows.map(r => String(r[f.i] ?? '').trim()).filter(Boolean);
      return { ...f, bool: vals.length > 0 && vals.every(v => api.YES.test(v) || api.NO.test(v)) }; });
}

/* ---------- Affichage ---------- */
function draw() {
  const dlg = $('setDlg'), sh = sheet(), esc = api.esc;
  if (!sh) { dlg.innerHTML = `<div class="set-head"><h2>Paramètres</h2><button class="close" data-close type="button" aria-label="Fermer">×</button></div><p class="set-empty">Saisie de la clé d’accès nécessaire pour charger la liste des délégataires.</p>`; return; }
  const q = norm(T.q || ''), list = sh.rows.map((r, ri) => ({ ri, n: name(ri) })).filter(x => x.n && (!q || norm(x.n).includes(q)));
  const pendingOf = ri => [...T.pending.values()].filter(p => p.ri === ri).length;
  dlg.innerHTML = `<div class="set-head"><h2>Mise à jour des délégataires <small>page de test</small></h2><button class="close" data-close type="button" aria-label="Fermer">×</button></div>
    <div class="set-main"><nav class="set-list"><input type="search" data-q placeholder="Rechercher un délégataire" value="${esc(T.q || '')}" aria-label="Rechercher un délégataire">
      <ul>${list.map(x => `<li><button type="button" data-pick="${x.ri}" class="${x.ri === T.sel ? 'on' : ''}">${esc(x.n)}${pendingOf(x.ri) ? ` <span class="badge">${pendingOf(x.ri)}</span>` : ''}</button></li>`).join('')}</ul>
      <p class="set-count">${list.length} délégataire${list.length > 1 ? 's' : ''}</p></nav>
      <section class="set-detail">${T.sel >= 0 ? detail() : '<p class="set-empty">Choisir un délégataire dans la liste.</p>'}</section></div>
    <div class="set-foot"><span>${T.pending.size ? `<b>${T.pending.size}</b> modification${T.pending.size > 1 ? 's' : ''} en attente d’envoi${sh.canWrite ? '' : ' · écriture non activée dans le script (PIERRE_WRITE_KEY)'}` : 'Aucune modification en attente'}</span>
      ${T.pending.size ? '<button type="button" class="ghost" data-undo-all>Tout annuler</button>' : ''}<button type="button" class="btn" data-send ${T.pending.size ? '' : 'disabled'}>Envoyer à la feuille</button></div>`;
}

function detail() {
  const esc = api.esc, ri = T.sel, row = sheet().rows[ri], d = T.doc && T.doc.ri === ri ? T.doc : null;
  const tabs = `<div class="set-tabs" role="tablist"><button type="button" role="tab" data-mode="auto" aria-selected="${T.mode === 'auto'}">Importer un document · analyse</button><button type="button" role="tab" data-mode="pdf" aria-selected="${T.mode === 'pdf'}">Lecteur du document · saisie</button></div>`;
  const what = d ? (d.kind === 'excel' ? `${d.sheets.length} feuille${d.sheets.length > 1 ? 's' : ''}` : `${d.pages} page${d.pages > 1 ? 's' : ''}`) : '';
  const file = `<label class="set-drop" data-drop><input type="file" data-file accept="${ACCEPT}" class="sr"><span class="set-drop-main">${d ? `<b>${esc(d.fileName)}</b> · ${what}${d.text ? '' : ' · aucun texte lisible (document scanné ?)'}` : '<b>Déposer un document ici</b> ou cliquer pour le choisir'}</span><small>PDF, Excel (.xlsx, .xls, .csv) ou texte · lu dans le navigateur, envoyé nulle part${d ? ' · déposer un autre fichier pour le remplacer' : ''}</small></label>`;
  const marges = d ? margesBlock(d) : '';
  const viewer = T.mode === 'pdf' ? (d?.kind === 'excel' ? excelView(d) : d?.url ? `<iframe class="set-pdf" title="Document" src="${d.url}#page=${d.page || 1}"></iframe>` : '<p class="set-empty">Importer un document pour l’afficher ici.</p>') : '';
  const rows = fields().map(f => fieldRow(f, ri, row, d)).join('');
  return `<h3>${esc(name(ri))}</h3>${tabs}${file}
    <div class="set-work ${T.mode}">${viewer}<div class="set-fields">${marges}<table class="set-table"><thead><tr><th>Information</th><th>Valeur</th>${d ? '<th>Dans le document</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function fieldRow(f, ri, row, d) {
  const esc = api.esc, v = String(row[f.i] ?? '').trim(), key = `${ri}:${f.i}`, p = T.pending.get(key);
  const ctrl = f.bool
    ? `<div class="seg" role="group" aria-label="${esc(f.h)}">${[['Oui', 'oui'], ['Non', 'non'], ['', 'vide']].map(([val, cls]) => `<button type="button" class="${cls}" data-set="${key}" data-val="${val}" aria-pressed="${v === val || (val && norm(v) === norm(val))}">${val || '—'}</button>`).join('')}</div>`
    : `<input type="text" data-text="${key}" value="${esc(v)}" aria-label="${esc(f.h)}">`;
  const sug = d ? suggestion(f, d) : null;
  const sugCell = d ? `<td class="sug">${sug ? `<span class="hint ${sug.val === 'Oui' ? 'y' : sug.val === 'Non' ? 'n' : ''}">${sug.val ? `Proposé : <b>${esc(sug.val)}</b>` : 'Extrait'}</span> <q>${esc(sug.ex)}</q> <small>${esc(where(d, sug.page))}</small>
      ${sug.val ? `<button type="button" class="mini" data-apply="${key}" data-val="${esc(sug.val)}">Appliquer</button>` : ''}<button type="button" class="mini ghost" data-page="${sug.page}">Voir</button>` : '<span class="hint">non trouvé</span>'}</td>` : '';
  return `<tr class="${p ? 'changed' : ''}"><th scope="row" title="${esc(f.h)}">${esc(f.h)}${p ? `<small>avant : ${esc(p.old || '(vide)')}</small>` : ''}</th><td>${ctrl}</td>${sugCell}</tr>`;
}

/* ---------- Analyse du document ---------- */
async function loadScript(src, global) {
  if (window[global]) return window[global];
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Lecteur indisponible (cdnjs) : réessayer plus tard.')); document.head.appendChild(s); });
  return window[global];
}
async function loadPdfJs() {
  const lib = await loadScript(PDFJS + 'pdf.min.js', 'pdfjsLib');
  lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  return lib;
}
// Lecteur Excel : tableau de la feuille choisie (onglets), 400 lignes au plus.
function excelView(d) {
  const esc = api.esc, k = Math.max(1, Math.min(d.page || 1, d.sheets.length)), sh = d.sheets[k - 1];
  return `<div class="set-xls"><div class="set-xls-tabs">${d.sheets.map((x, i) => `<button type="button" data-page="${i + 1}" aria-pressed="${i + 1 === k}">${esc(x.name)}</button>`).join('')}</div>
    <div class="set-xls-grid"><table>${sh.rows.map((r, ri) => `<tr>${r.map(c => ri ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`).join('')}</tr>`).join('')}</table></div></div>`;
}
async function readFile(file, ri) {
  if (T.doc?.url) URL.revokeObjectURL(T.doc.url);
  const d = { ri, fileName: file.name, pages: 1, text: '', chunks: [], url: '', page: 1 };
  if (/\.txt$/i.test(file.name) || file.type === 'text/plain') { d.text = await file.text(); d.chunks = [{ page: 1, text: d.text }]; }
  else if (/\.(xlsx|xlsm|xls|csv)$/i.test(file.name)) {
    // Excel : une « page » par feuille ; chaque ligne devient une phrase (cellules séparées par « · »), et « intitulé : valeur »
    // quand la 1re ligne porte des intitulés — ainsi l'analyse trouve les informations et les marges comme dans un PDF.
    const X = await loadScript(SHEETJS, 'XLSX'), wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
    d.kind = 'excel'; d.sheets = [];
    wb.SheetNames.forEach((nm, k) => { const m = X.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: false, defval: '' }).map(r => r.map(c => String(c ?? '').trim()));
      const rows = m.filter(r => r.some(Boolean)); d.sheets.push({ name: nm, rows: rows.slice(0, 400) });
      const head = rows[0] || [], lines = rows.map((r, ri) => ri && head.some(Boolean) ? r.map((c, ci) => c ? (head[ci] ? `${head[ci]} : ${c}` : c) : '').filter(Boolean).join(' · ') : r.filter(Boolean).join(' · '));
      d.chunks.push({ page: k + 1, text: lines.map(l => l + '.').join('\n') }); });
    d.pages = d.sheets.length; d.text = d.chunks.map(c => c.text).join('\n');
  }
  else {
    d.url = URL.createObjectURL(file);
    const lib = await loadPdfJs(), pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise; d.pages = pdf.numPages;
    for (let p = 1; p <= pdf.numPages; p++) { const tc = await (await pdf.getPage(p)).getTextContent();
      const t = tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' '); d.chunks.push({ page: p, text: t }); }
    d.text = d.chunks.map(c => c.text).join('\n');
  }
  d.sentences = d.chunks.flatMap(c => c.text.split(/(?<=[.;!?])\s+(?=[A-ZÀ-Ý0-9«])|\n+/).map(s => s.trim()).filter(s => s.length > 3).map(s => ({ page: c.page, s, n: norm(s) })));
  T.doc = d;
}
const keywords = h => [...new Set(norm(h).split(/[^a-z0-9+,]+/).filter(w => w.length >= 3 && !STOP.has(w)))];
const stem = w => w.length > 6 ? w.slice(0, 6) : w;
// Information Oui / Non : phrase du document qui contient le plus de mots de l'intitulé (≥ 60 %) ; « Non » si la phrase est négative.
// Champ texte : marges → montant / % ; dates → date la plus récente de la phrase. Toujours une proposition, jamais appliquée seule.
function suggestion(f, d) {
  const kw = keywords(f.h); if (!kw.length || !d.sentences?.length) return null;
  let best = null;
  for (const x of d.sentences) { const hit = kw.filter(w => x.n.includes(stem(w))).length / kw.length; if (hit >= .6 && (!best || hit > best.hit)) best = { ...x, hit }; }
  if (!best) return null;
  const ex = best.s.length > 220 ? best.s.slice(0, 217) + '…' : best.s;
  // Excel ou tableau : valeur Oui / Non écrite dans la cellule (« Valeur : Non ») prioritaire sur la détection de négation
  const cell = best.n.match(/(?::|·)\s*(oui|non)\b/);
  if (f.bool) return { val: cell ? (cell[1] === 'oui' ? 'Oui' : 'Non') : NEG.test(best.n) ? 'Non' : 'Oui', ex, page: best.page };
  const date = best.s.match(/\b(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2} (?:janv|f[ée]v|mars|avr|mai|juin|juil|ao[uû]t|sept|oct|nov|d[ée]c)[a-zé.]* \d{4})\b/i);
  const amount = best.s.match(/[-+]?\d+(?:[ ,.]\d+)?\s?(?:%|€\s?\/?\s?m²|€)/);
  return { val: /date|mise a jour|rdv|rendez/.test(norm(f.h)) && date ? date[0] : /marge|taux|montant|loyer/.test(norm(f.h)) && amount ? amount[0].trim() : '', ex, page: best.page };
}
// Marges : toutes les phrases qui parlent de marge(s) avec un pourcentage ou un montant.
function margesBlock(d) {
  const esc = api.esc, m = (d.sentences || []).filter(x => /\bmarges?\b/.test(x.n) && /\d\s?(%|€)/.test(x.s)).slice(0, 12);
  return `<div class="set-marges"><span class="kicker">Marges repérées dans le document</span>${m.length ? `<ul>${m.map(x => `<li><q>${esc(x.s.length > 240 ? x.s.slice(0, 237) + '…' : x.s)}</q> <small>${esc(where(d, x.page))}</small> <button type="button" class="mini ghost" data-page="${x.page}">Voir</button></li>`).join('')}</ul>` : '<p class="set-empty">Aucune phrase mentionnant une marge chiffrée.</p>'}</div>`;
}

/* ---------- Modifications : site mis à jour tout de suite, feuille à l'envoi ---------- */
function setValue(key, val) {
  const [ri, ci] = key.split(':').map(Number), row = sheet().rows[ri], cur = String(row[ci] ?? '');
  const p = T.pending.get(key), old = p ? p.old : cur;
  row[ci] = val;
  if (String(val).trim() === String(old).trim()) T.pending.delete(key); else T.pending.set(key, { ri, ci, old, value: val });
  api.refreshView();
}

async function send() {
  const sh = sheet(), esc = api.esc, list = [...T.pending.values()];
  const box = document.createElement('div'); box.className = 'set-send';
  box.innerHTML = `<h3>Envoyer ${list.length} modification${list.length > 1 ? 's' : ''} à la feuille</h3>
    <ul>${list.map(p => `<li><b>${esc(name(p.ri))}</b> · ${esc(sh.headers[p.ci])} : ${esc(p.old || '(vide)')} → <b>${esc(p.value || '(vide)')}</b></li>`).join('')}</ul>
    <label>Clé d’écriture <input type="password" data-wkey autocomplete="off" value="${esc(T.writeKey)}"></label>
    <p class="err" data-send-err role="alert"></p><div class="row"><button type="button" class="ghost" data-send-cancel>Annuler</button><button type="button" class="btn" data-send-go>Envoyer</button></div>`;
  $('setDlg').appendChild(box); box.querySelector('[data-wkey]').focus();
}
async function sendGo(box) {
  const sh = sheet(), list = [...T.pending.entries()], err = box.querySelector('[data-send-err]'), go = box.querySelector('[data-send-go]');
  T.writeKey = box.querySelector('[data-wkey]').value.trim();
  if (T.writeKey.length < 16) { err.textContent = 'Clé d’écriture trop courte.'; return; }
  go.disabled = true; err.textContent = 'Envoi en cours…';
  try {
    // tests locaux : faux pont (127.0.0.1 / localhost seulement)
    const req = ['127.0.0.1', 'localhost'].includes(location.hostname) && window.__pierreSendMock ? window.__pierreSendMock : bridgeRequest;
    const r = await req(api.EXEC_URL, { key: api.S.key, mode: 'update', writeKey: T.writeKey, source: `Site délégataires (test)${T.doc ? ` · ${T.doc.fileName}` : ''}`,
      changes: list.map(([, p]) => ({ row: sh.rowNumbers[p.ri], col: p.ci, header: sh.headers[p.ci], old: p.old, value: p.value })) }, 60000);
    const failed = [];
    (r.results || []).forEach((res, i) => { const [key, p] = list[i]; if (res.ok) T.pending.delete(key); else failed.push(`${name(p.ri)} · ${sh.headers[p.ci]} : ${res.error}${res.conflict ? ` (valeur actuelle : « ${res.current} »)` : ''}`); });
    if (failed.length) { err.innerHTML = `${r.written} écrite${r.written > 1 ? 's' : ''}, ${failed.length} refusée${failed.length > 1 ? 's' : ''} :<br>${failed.map(api.esc).join('<br>')}`; go.disabled = false; draw(); $('setDlg').appendChild(box); return; }
    box.remove(); draw(); toastSet(`${r.written} modification${r.written > 1 ? 's' : ''} enregistrée${r.written > 1 ? 's' : ''} dans la feuille.`);
  } catch (e) { if (e.authError) T.writeKey = ''; err.textContent = e.message; go.disabled = false; }
}
function toastSet(msg) { const t = document.createElement('p'); t.className = 'set-toast'; t.textContent = msg; $('setDlg').appendChild(t); setTimeout(() => t.remove(), 4000); }

/* ---------- Évènements ---------- */
function onClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.matches('[data-close]')) return $('setDlg').close();
  if (b.dataset.pick != null) { T.sel = Number(b.dataset.pick); return draw(); }
  if (b.dataset.mode) { T.mode = b.dataset.mode; return draw(); }
  if (b.dataset.set) { setValue(b.dataset.set, b.dataset.val); return draw(); }
  if (b.dataset.apply) { setValue(b.dataset.apply, b.dataset.val); return draw(); }
  if (b.dataset.page && T.doc) { T.doc.page = Number(b.dataset.page); if (T.mode !== 'pdf' && T.doc.url) T.mode = 'pdf'; return draw(); }
  if (b.matches('[data-undo-all]')) { for (const [key, p] of T.pending) sheet().rows[p.ri][p.ci] = p.old; T.pending.clear(); api.refreshView(); return draw(); }
  if (b.matches('[data-send]')) return send();
  if (b.matches('[data-send-cancel]')) return b.closest('.set-send').remove();
  if (b.matches('[data-send-go]')) return sendGo(b.closest('.set-send'));
}
async function loadDoc(f) {
  const lab = $('setDlg').querySelector('[data-drop] .set-drop-main');
  if (!/\.(pdf|xlsx|xlsm|xls|csv|txt)$/i.test(f.name)) { if (lab) lab.textContent = `Format non pris en charge : ${f.name} (PDF, Excel ou texte).`; return; }
  if (lab) lab.textContent = 'Lecture du document…';
  try { await readFile(f, T.sel); } catch (err) { if (lab) lab.textContent = err.message; return; }
  draw();
}
function onInput(e) { if (e.target.matches('[data-q]')) { T.q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $('setDlg').querySelector('[data-q]'); i.focus(); i.setSelectionRange(pos, pos); } }
async function onChange(e) {
  const t = e.target;
  if (t.matches('[data-text]')) { setValue(t.dataset.text, t.value.trim()); return draw(); }
  if (t.matches('[data-file]') && t.files[0]) loadDoc(t.files[0]);
}
