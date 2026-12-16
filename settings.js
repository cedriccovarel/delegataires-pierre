// v1.8.0 — menu « Paramètres » (page de test /test/ jusqu'en v1.15, page principale depuis v1.16.0) de mise à jour des délégataires.
// 1. Liste des délégataires (feuille Google, déjà lue par le pont).
// 2. Pour un délégataire : importer un document (PDF ou texte) → analyse : marges, dates et présence des informations
//    recherchées, proposées avec l'extrait et la page — rien n'est appliqué sans clic ; ou lecteur PDF + saisie manuelle.
// 3. Chaque bascule Oui / Non (ou champ texte) met à jour le site tout de suite (fiche ouverte réaffichée).
// 4. « Envoyer à la feuille » : écriture par le pont avec la clé d'écriture (distincte de la clé de lecture), contrôle
//    de l'ancienne valeur côté serveur (conflit si la feuille a changé), journal dans l'onglet JOURNAL_SITE.
// v1.14.0 : document ouvert directement depuis Google Drive (lien de fichier ou de dossier, ou liens Drive de la ligne),
//    lu par le pont (pont v1.5, clé d'écriture) ; fin d'analyse : « Copier pour le Sheet » (ligne au format du Sheet,
//    à coller tel quel) et « Télécharger Excel » (même format + onglet des modifications).
import { bridgeRequest } from './bridge.js?v=1.8.0';

const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const SHEETJS = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
const ACCEPT = '.pdf,.xlsx,.xls,.csv,.txt';
const where = (d, n) => d?.kind === 'excel' ? `feuille « ${d.sheets[n - 1]?.name || n} »` : `p. ${n}`;
const $ = id => document.getElementById(id);
const STOP = new Set('de des du la le les un une et ou a au aux en dans sur par pour avec est sont the of l d qu que qui ce cet cette ses son sa leur leurs pas non oui exige exigee accepte acceptes dont lors si ne plus moins tout tous toute toutes y'.split(' '));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ');
const NEG = /\b(ne|n)\b[^.;]{0,40}\b(pas|aucun|aucune|jamais|plus)\b|\baucune?\b|\bsans\b|\bnon (exige|requis|obligatoire|retenu|applicable)|\bexclue?s?\b|\bpas de\b/;

let api, T = { sel: -1, pending: new Map(), orig: new Map(), doc: null, mode: 'auto', writeKey: '', drive: null };
const isDrive = u => /^https:\/\/(drive|docs)\.google\.com\//i.test(String(u));

export function initSettings(a) {
  api = a;
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'data view-toggle set-btn'; btn.id = 'setBtn'; btn.textContent = 'Paramètres';
  btn.title = 'Mise à jour des informations des délégataires';
  document.querySelector('.bar').appendChild(btn);
  const dlg = document.createElement('dialog');
  dlg.id = 'setDlg'; dlg.className = 'set'; dlg.setAttribute('aria-label', 'Paramètres : mise à jour des délégataires');
  document.body.appendChild(dlg);
  // v1.19.0 : clé d'écriture demandée une seule fois (premier clic), gardée en mémoire de l'onglet seulement
  btn.onclick = () => { if (!T.writeKey && !T.keySkip) T.keyStep = true; draw(); dlg.showModal(); dlg.querySelector('[data-wkey-first]')?.focus(); };
  dlg.addEventListener('click', onClick); dlg.addEventListener('input', onInput); dlg.addEventListener('change', onChange); dlg.addEventListener('keydown', onKey);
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
  // v1.17.0 : mode lecteur = fenêtre pleine largeur, liste masquée, lecteur agrandi à côté des champs
  dlg.classList.toggle('reading', !!sh && T.sel >= 0 && T.mode === 'pdf');
  if (!sh) { dlg.innerHTML = `<div class="set-head"><h2>Paramètres</h2><button class="close" data-close type="button" aria-label="Fermer">×</button></div><p class="set-empty">Saisie de la clé d’accès nécessaire pour charger la liste des délégataires.</p>`; return; }
  if (T.keyStep) { dlg.innerHTML = keyScreen(); return; }
  const q = norm(T.q || ''), list = sh.rows.map((r, ri) => ({ ri, n: name(ri) })).filter(x => x.n && (!q || norm(x.n).includes(q)));
  const pendingOf = ri => [...T.pending.values()].filter(p => p.ri === ri).length;
  dlg.innerHTML = `<div class="set-head"><h2>Mise à jour des délégataires</h2><button class="close" data-close type="button" aria-label="Fermer">×</button></div>
    <div class="set-main"><nav class="set-list"><input type="search" data-q placeholder="Rechercher un délégataire" value="${esc(T.q || '')}" aria-label="Rechercher un délégataire">
      <ul>${list.map(x => `<li><button type="button" data-pick="${x.ri}" class="${x.ri === T.sel ? 'on' : ''}">${esc(x.n)}${pendingOf(x.ri) ? ` <span class="badge">${pendingOf(x.ri)}</span>` : ''}</button></li>`).join('')}</ul>
      <p class="set-count">${list.length} délégataire${list.length > 1 ? 's' : ''}</p></nav>
      <section class="set-detail">${T.sel >= 0 ? detail() : '<p class="set-empty">Choisir un délégataire dans la liste.</p>'}</section></div>
    <div class="set-foot"><button type="button" class="set-keystate" data-wkey-forget title="${T.writeKey ? 'Oublier la clé d’écriture de cet onglet' : 'Saisir la clé d’écriture'}">${T.writeKey ? 'Clé d’écriture enregistrée' : 'Sans clé d’écriture'}</button><span>${T.pending.size ? `<b>${T.pending.size}</b> modification${T.pending.size > 1 ? 's' : ''} en attente d’envoi${sh.canWrite ? '' : ' · écriture non activée dans le script (PIERRE_WRITE_KEY)'}` : 'Aucune modification en attente'}</span>
      ${T.pending.size ? '<button type="button" class="ghost" data-undo-all>Tout annuler</button>' : ''}<button type="button" class="btn" data-send ${T.pending.size ? '' : 'disabled'}>Envoyer à la feuille</button></div>`;
  // v1.18.0 : onglet lecteur → dossier Drive de la ligne ouvert automatiquement (une fois par délégataire)
  if (T.mode === 'pdf' && T.sel >= 0 && T.drive?.ri !== T.sel) { const ri = T.sel, l = rowDriveLink(ri); T.drive = { ri, stack: [] }; if (l) setTimeout(() => { if (T.sel === ri) loadDrive(l); }); }
}

function detail() {
  const esc = api.esc, ri = T.sel, row = sheet().rows[ri], d = T.doc && T.doc.ri === ri ? T.doc : null;
  const tabs = `<div class="set-tabs" role="tablist"><button type="button" role="tab" data-mode="auto" aria-selected="${T.mode === 'auto'}">Importer un document · analyse</button><button type="button" role="tab" data-mode="pdf" aria-selected="${T.mode === 'pdf'}">Lecteur du document · saisie</button></div>`;
  const what = d ? (d.kind === 'excel' ? `${d.sheets.length} feuille${d.sheets.length > 1 ? 's' : ''}` : `${d.pages} page${d.pages > 1 ? 's' : ''}`) : '';
  const file = `<label class="set-drop" data-drop><input type="file" data-file accept="${ACCEPT}" class="sr"><span class="set-drop-main">${d ? `<b>${esc(d.fileName)}</b> · ${what}${d.text ? '' : ' · aucun texte lisible (document scanné ?)'}` : '<b>Déposer un document ici</b> ou cliquer pour le choisir'}</span><small>PDF, Excel (.xlsx, .xls, .csv) ou texte · lu dans le navigateur, envoyé nulle part${d ? ' · déposer un autre fichier pour le remplacer' : ''}</small></label>`;
  const marges = d ? margesBlock(d) : '';
  const end = endBlock(ri);
  // v1.18.0 : lecteur = liste des documents du dossier Drive de la ligne (à gauche) + document choisi
  const docView = d?.kind === 'excel' ? excelView(d) : d?.preview ? `<iframe class="set-pdf" title="Aperçu Google Drive" src="${esc(d.preview)}" allow="autoplay"></iframe>`
    : d?.url ? `<iframe class="set-pdf" title="Document" src="${d.url}#page=${d.page || 1}&navpanes=0&view=FitH"></iframe>`
    : `<p class="set-empty">${rowDriveLink(ri) ? 'Choisir un document dans la liste Drive, à gauche, ou déposer un fichier.' : 'Coller le lien du dossier Drive, à gauche, ou déposer un fichier.'}</p>`;
  const viewer = T.mode === 'pdf' ? `<div class="set-viewer">${filesPane(ri)}<div class="set-doc">${docView}</div></div>` : '';
  const rows = fields().map(f => fieldRow(f, ri, row, d)).join('');
  return `<h3>${esc(name(ri))}</h3>${tabs}${file}${T.mode === 'pdf' ? '' : driveBlock(ri, row)}
    <div class="set-work ${T.mode}">${viewer}<div class="set-fields">${marges}<table class="set-table"><thead><tr><th>Information</th><th>Valeur</th>${d ? '<th>Dans le document</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>${end}</div></div>`;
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
  if (file.gsheets) fromSheets(d, file.gsheets); // Google Sheets lu par le pont (valeurs des onglets)
  else if (/\.txt$/i.test(file.name) || file.type === 'text/plain') { d.text = await file.text(); d.chunks = [{ page: 1, text: d.text }]; }
  else if (/\.(xlsx|xlsm|xls|csv)$/i.test(file.name)) {
    // Excel : une « page » par feuille ; chaque ligne devient une phrase (cellules séparées par « · »), et « intitulé : valeur »
    // quand la 1re ligne porte des intitulés — ainsi l'analyse trouve les informations et les marges comme dans un PDF.
    const X = await loadScript(SHEETJS, 'XLSX'), wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
    fromSheets(d, wb.SheetNames.map(nm => ({ name: nm, rows: X.utils.sheet_to_json(wb.Sheets[nm], { header: 1, raw: false, defval: '' }) })));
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
function fromSheets(d, list) {
  d.kind = 'excel'; d.sheets = [];
  list.forEach(({ name: nm, rows: raw }, k) => { const rows = (raw || []).map(r => r.map(c => String(c ?? '').trim())).filter(r => r.some(Boolean));
    d.sheets.push({ name: nm, rows: rows.slice(0, 400) });
    const head = rows[0] || [], lines = rows.map((r, ri) => ri && head.some(Boolean) ? r.map((c, ci) => c ? (head[ci] ? `${head[ci]} : ${c}` : c) : '').filter(Boolean).join(' · ') : r.filter(Boolean).join(' · '));
    d.chunks.push({ page: k + 1, text: lines.map(l => l + '.').join('\n') }); });
  d.pages = d.sheets.length; d.text = d.chunks.map(c => c.text).join('\n');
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
  if (!T.orig.has(key)) T.orig.set(key, cur);
  row[ci] = val;
  if (String(val).trim() === String(old).trim()) T.pending.delete(key); else T.pending.set(key, { ri, ci, old, value: val });
  api.refreshView();
}

async function send() {
  const sh = sheet(), esc = api.esc, list = [...T.pending.values()];
  const box = document.createElement('div'); box.className = 'set-send';
  box.innerHTML = `<h3>Envoyer ${list.length} modification${list.length > 1 ? 's' : ''} à la feuille</h3>
    <ul>${list.map(p => `<li><b>${esc(name(p.ri))}</b> · ${esc(sh.headers[p.ci])} : ${esc(p.old || '(vide)')} → <b>${esc(p.value || '(vide)')}</b></li>`).join('')}</ul>
    ${T.writeKey ? '' : '<label>Clé d’écriture <input type="password" data-wkey autocomplete="off"></label>'}
    <p class="err" data-send-err role="alert"></p><div class="row"><button type="button" class="ghost" data-send-cancel>Annuler</button><button type="button" class="btn" data-send-go>Envoyer</button></div>`;
  $('setDlg').appendChild(box); (box.querySelector('[data-wkey]') || box.querySelector('[data-send-go]')).focus();
}
async function sendGo(box) {
  const sh = sheet(), list = [...T.pending.entries()], err = box.querySelector('[data-send-err]'), go = box.querySelector('[data-send-go]');
  const wk = box.querySelector('[data-wkey]'); if (wk) T.writeKey = wk.value.trim();
  if (T.writeKey.length < 16) { err.textContent = 'Clé d’écriture trop courte.'; return; }
  go.disabled = true; err.textContent = 'Envoi en cours…';
  try {
    const r = await bridge({ key: api.S.key, mode: 'update', writeKey: T.writeKey, source: `Site délégataires${T.doc ? ` · ${T.doc.fileName}` : ''}`,
      changes: list.map(([, p]) => ({ row: sh.rowNumbers[p.ri], col: p.ci, header: sh.headers[p.ci], old: p.old, value: p.value })) }, 60000);
    const failed = [], unesc = t => String(t ?? '').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    (r.results || []).forEach((res, i) => { const [key, p] = list[i]; if (res.ok) T.pending.delete(key); else failed.push(`${name(p.ri)} · ${sh.headers[p.ci]} : ${unesc(res.error)}${res.conflict ? ` (valeur actuelle : « ${res.current} »)` : ''}`); });
    if (failed.length) { err.innerHTML = `${r.written} écrite${r.written > 1 ? 's' : ''}, ${failed.length} refusée${failed.length > 1 ? 's' : ''} :<br>${failed.map(api.esc).join('<br>')}`; go.disabled = false; draw(); $('setDlg').appendChild(box); return; }
    box.remove(); draw(); toastSet(`${r.written} modification${r.written > 1 ? 's' : ''} enregistrée${r.written > 1 ? 's' : ''} dans la feuille.`);
  } catch (e) { if (e.authError && T.writeKey) { T.writeKey = ''; box.remove(); draw(); send(); $('setDlg').querySelector('.set-send [data-send-err]').textContent = e.message; return; } err.textContent = String(e.message).replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'); go.disabled = false; }
}
// tests locaux : faux pont (127.0.0.1 / localhost seulement)
function bridge(params, timeout = 60000) {
  const req = ['127.0.0.1', 'localhost'].includes(location.hostname) && window.__pierreSendMock ? window.__pierreSendMock : bridgeRequest;
  return req(api.EXEC_URL, params, timeout);
}
function toastSet(msg) { const t = document.createElement('p'); t.className = 'set-toast'; t.textContent = msg; $('setDlg').appendChild(t); setTimeout(() => t.remove(), 4000); }

/* ---------- Évènements ---------- */
function onClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.matches('[data-close]')) return $('setDlg').close();
  if (b.matches('[data-wkey-go]')) return checkKey();
  if (b.matches('[data-wkey-skip]')) { T.keyStep = false; T.keySkip = true; return draw(); }
  if (b.matches('[data-wkey-forget]')) { T.writeKey = ''; T.keySkip = false; T.keyStep = true; draw(); return $('setDlg').querySelector('[data-wkey-first]')?.focus(); }
  if (b.dataset.pick != null) { T.sel = Number(b.dataset.pick); return draw(); }
  if (b.dataset.mode) { T.mode = b.dataset.mode; return draw(); }
  if (b.dataset.set) { setValue(b.dataset.set, b.dataset.val); return draw(); }
  if (b.dataset.apply) { setValue(b.dataset.apply, b.dataset.val); return draw(); }
  if (b.dataset.page && T.doc) { T.doc.page = Number(b.dataset.page); if (T.mode !== 'pdf' && T.doc.url) T.mode = 'pdf'; return draw(); }
  if (b.matches('[data-undo-all]')) { for (const [key, p] of T.pending) sheet().rows[p.ri][p.ci] = p.old; T.pending.clear(); api.refreshView(); return draw(); }
  if (b.matches('[data-send]')) return send();
  if (b.matches('[data-send-cancel]')) return b.closest('.set-send').remove();
  if (b.matches('[data-send-go]')) return sendGo(b.closest('.set-send'));
  if (b.dataset.drive) return loadDrive(b.dataset.drive);
  if (b.dataset.driveFile) return loadDrive(`https://drive.google.com/file/d/${b.dataset.driveFile}/view`);
  if (b.dataset.driveFolder) return loadDrive(`https://drive.google.com/drive/folders/${b.dataset.driveFolder}`, { nav: 'sub' });
  if (b.matches('[data-drive-up]')) { const st = T.drive, up = st?.stack?.[st.stack.length - 2]; if (up) loadDrive(`https://drive.google.com/drive/folders/${up.id}`, { nav: 'up' }); return; }
  if (b.matches('[data-drive-other]')) { T.drive.showPaste = true; return draw(); }
  if (b.matches('[data-drive-go]')) return loadDrive(b.closest('[data-drive-box]').querySelector('[data-drive-url]').value, { paste: true });
  if (b.matches('[data-drive-close]')) { T.drive = { ri: T.sel, stack: [] }; return draw(); }
  if (b.matches('[data-copy-row]')) return copyRow(T.sel);
  if (b.matches('[data-xlsx]')) return downloadXlsx(T.sel);
}
async function loadDoc(f) {
  const lab = $('setDlg').querySelector('[data-drop] .set-drop-main');
  if (!f.gsheets && !/\.(pdf|xlsx|xlsm|xls|csv|txt)$/i.test(f.name)) { if (lab) lab.textContent = `Format non pris en charge : ${f.name} (PDF, Excel ou texte).`; return; }
  if (lab) lab.textContent = 'Lecture du document…';
  try { await readFile(f, T.sel); } catch (err) { if (lab) lab.textContent = err.message; return; }
  draw();
}
function onKey(e) { if (e.key === 'Enter' && e.target.matches('[data-wkey-first]')) { e.preventDefault(); return checkKey(); }
  onKeyDrive(e); }
function onKeyDrive(e) { if (e.key === 'Enter' && e.target.matches('[data-drive-url],[data-drive-wkey]')) { e.preventDefault(); loadDrive(e.target.closest('[data-drive-box]').querySelector('[data-drive-url]').value, { paste: true }); } }
function onInput(e) { if (e.target.matches('[data-q]')) { T.q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $('setDlg').querySelector('[data-q]'); i.focus(); i.setSelectionRange(pos, pos); } }
async function onChange(e) {
  const t = e.target;
  if (t.matches('[data-text]')) { setValue(t.dataset.text, t.value.trim()); return draw(); }
  if (t.matches('[data-file]') && t.files[0]) loadDoc(t.files[0]);
}

/* ---------- v1.14.0 : document depuis Google Drive ---------- */
// Colonne des liens Drive : « Lien documents marges locales » (intitulé), sinon 1re colonne contenant des liens Drive.
function driveCol() {
  const sh = sheet(); let i = sh.headers.findIndex(h => /lien.*(doc|marge)|marges? locales?/.test(norm(h)));
  if (i < 0) i = sh.headers.findIndex((h, c) => sh.rows.some(r => api.cellLinks(r, c).some(isDrive)));
  return i;
}
function rowDriveLink(ri) {
  const row = sheet().rows[ri], c = driveCol(), first = i => api.cellLinks(row, i).find(isDrive) || '';
  if (c >= 0 && first(c)) return first(c);
  for (let i = 0; i < row.length; i++) if (first(i)) return first(i);
  return '';
}
const wkeyInput = () => '<input type="password" data-drive-wkey placeholder="Clé d’écriture" autocomplete="off" aria-label="Clé d’écriture">';
// Onglet lecteur : volet gauche = dossier Drive de la ligne (sous-dossiers, documents), ou champ pour coller un lien.
function filesPane(ri) {
  const esc = api.esc, st = T.drive?.ri === ri ? T.drive : {}, link = rowDriveLink(ri), c = driveCol();
  const when = f => `${f.updated ? new Date(f.updated).toLocaleDateString('fr-FR') : ''}${f.size ? ` · ${f.size > 1048576 ? (f.size / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(f.size / 1024)) + ' Ko'}` : ''}`;
  let body = '';
  if (st.busy) body = `<p class="set-files-msg">${esc(st.busy)}</p>`;
  else if (st.files) body = `${st.stack.length > 1 ? `<button type="button" class="set-files-up" data-drive-up>‹ ${esc(st.stack[st.stack.length - 2].name)}</button>` : ''}
    <p class="set-files-dir">${esc(st.folder)}</p>
    <ul>${(st.folders || []).map(f => `<li><button type="button" class="dir" data-drive-folder="${esc(f.id)}">${esc(f.name)}</button></li>`).join('')}
    ${st.files.map(f => `<li><button type="button" class="${st.active === f.id ? 'on' : ''}" data-drive-file="${esc(f.id)}" title="${esc(f.name)}">${esc(f.name)}<small>${when(f)}</small></button></li>`).join('')}</ul>
    ${st.embed ? '<p class="set-files-msg">Liste affichée par Google Drive au centre (un clic ouvre le document dans un nouvel onglet).</p>' : !st.files.length && !(st.folders || []).length ? '<p class="set-files-msg">Dossier vide (ni PDF, ni Excel, ni Google Sheets).</p>' : ''}`;
  const paste = !link || st.showPaste || st.needKey
    ? `<div class="set-files-paste" data-drive-box><label>${link ? 'Autre lien Drive' : 'Aucun lien Drive pour ce délégataire'}</label>
        <input type="url" data-drive-url placeholder="Coller le lien du dossier Drive" aria-label="Lien Google Drive" value="${esc(st.pasteValue || '')}">
        ${st.needKey ? wkeyInput() : ''}<button type="button" class="mini" data-drive-go>Ouvrir</button>
        ${!link && c >= 0 ? `<small>Le lien sera écrit dans « ${esc(sheet().headers[c])} » à l’envoi à la feuille.</small>` : ''}</div>`
    : '<button type="button" class="set-files-other" data-drive-other>Autre lien Drive…</button>';
  return `<aside class="set-files" aria-label="Documents Google Drive"><span class="kicker">Documents Drive</span>${body}${st.msg ? `<p class="set-files-msg err">${esc(st.msg)}</p>` : ''}${paste}</aside>`;
}
// Onglet analyse : liens Drive de la ligne + champ pour coller un lien (liste du dossier sous le champ).
function driveBlock(ri, row) {
  const esc = api.esc, sh = sheet(), own = [];
  sh.headers.forEach((h, i) => api.cellLinks(row, i).filter(isDrive).forEach(u => { if (!own.some(o => o.u === u)) own.push({ u, h: h || `Colonne ${i + 1}` }); }));
  const dr = T.drive && T.drive.ri === ri ? T.drive : null;
  const list = dr?.files ? `<div class="set-drive-list"><span>Dossier « ${esc(dr.folder)} » · ${dr.files.length} fichier${dr.files.length > 1 ? 's' : ''} lisible${dr.files.length > 1 ? 's' : ''}</span><button type="button" class="mini ghost" data-drive-close>Fermer</button>
      <ul>${(dr.folders || []).map(f => `<li><button type="button" class="mini ghost" data-drive-folder="${esc(f.id)}">Dossier · ${esc(f.name)}</button></li>`).join('')}${dr.files.map(f => `<li><button type="button" class="mini ghost" data-drive-file="${esc(f.id)}">${esc(f.name)}</button> <small>${f.updated ? new Date(f.updated).toLocaleDateString('fr-FR') : ''}</small></li>`).join('') || '<li class="set-empty">Aucun PDF, Excel ou Google Sheets dans ce dossier.</li>'}</ul></div>` : '';
  return `<div class="set-drive" data-drive-box><span class="kicker">Ou ouvrir depuis Google Drive</span>
    ${own.length ? `<div class="set-drive-own">${own.map((o, k) => `<button type="button" class="mini" data-drive="${esc(o.u)}" title="${esc(o.u)}">Lien Drive${own.length > 1 ? ` ${k + 1}` : ''} · ${esc(o.h)}</button>`).join('')}</div>` : ''}
    <div class="set-drive-row"><input type="url" data-drive-url placeholder="Coller un lien Google Drive (fichier ou dossier)" aria-label="Lien Google Drive" value="${esc(dr?.pasteValue || '')}">
      ${dr?.needKey ? wkeyInput() : ''}
      <button type="button" class="mini" data-drive-go>Ouvrir</button></div>
    <p class="set-drive-msg" role="status">${esc(dr?.busy || dr?.msg || '')}</p>
    ${list}</div>`;
}
// Lecture par le pont (v1.6) : clé de lecture pour les liens du tableur, clé d'écriture pour un autre lien.
// o.paste : lien collé → écrit dans la colonne des liens Drive si elle est vide (envoyé avec « Envoyer à la feuille »).
// o.nav : 'sub' (ouvrir un sous-dossier) / 'up' (dossier parent) ; sinon nouveau dossier racine.
async function loadDrive(url, o = {}) {
  url = String(url || '').trim(); const ri = T.sel, dlg = $('setDlg');
  const wk = dlg.querySelector('[data-drive-wkey]'); if (wk && wk.value.trim()) T.writeKey = wk.value.trim();
  if (T.drive?.ri !== ri) T.drive = { ri, stack: [] };
  const st = T.drive, set = k => { Object.assign(st, k); if (T.sel === ri && dlg.open) draw(); };
  if (!isDrive(url)) return set({ msg: 'Lien Google Drive attendu (drive.google.com ou docs.google.com).', pasteValue: url });
  const isFolder = /\/folders\//.test(url);
  set({ busy: isFolder ? 'Lecture du dossier Drive…' : 'Ouverture du document…', msg: '' });
  try {
    const p = { key: api.S.key, mode: 'drive', url }; if (T.writeKey) p.writeKey = T.writeKey;
    const r = await bridge(p, 120000);
    if (r.needWrite) return set({ busy: '', needKey: true, showPaste: true, pasteValue: url, msg: r.error });
    if (r.embed) { if (T.doc?.ri === ri && T.doc.url) URL.revokeObjectURL(T.doc.url);
      T.doc = { ri, fileName: r.folder, pages: 0, text: '', chunks: [], sentences: [], url: '', page: 1, preview: `https://drive.google.com/embeddedfolderview?id=${r.folderId}#list` };
      return set({ busy: '', files: [], folders: [], folder: r.folder, stack: [{ id: r.folderId, name: r.folder }], msg: r.error, needKey: false, embed: true }); }
    if (!r.files && !r.b64 && r.kind !== 'sheet' && !r.tooBig) throw new Error('Lecture Drive non disponible : pont Apps Script à redéployer.');
    Object.assign(st, { needKey: false, busy: '' });
    if (o.paste) { const c = driveCol(); if (c >= 0 && !String(sheet().rows[ri][c] ?? '').trim()) setValue(`${ri}:${c}`, url); Object.assign(st, { showPaste: false, pasteValue: '' }); }
    if (r.files) {
      const here = { id: r.folderId, name: r.folder }, stack = o.nav === 'sub' ? [...st.stack, here] : o.nav === 'up' ? st.stack.slice(0, -1) : [here];
      return set({ embed: false, files: r.files, folders: r.folders || [], folder: r.folder, stack, msg: r.skipped ? `${r.skipped} élément${r.skipped > 1 ? 's' : ''} non lisible${r.skipped > 1 ? 's' : ''} par le script (droits Drive).` : '' });
    }
    if (T.doc?.url) URL.revokeObjectURL(T.doc.url);
    if (r.tooBig) { T.doc = { ri, fileName: r.name, pages: 0, text: '', chunks: [], sentences: [], url: '', page: 1, preview: `https://drive.google.com/file/d/${r.id}/preview` }; return set({ active: r.id, msg: r.error }); }
    let file;
    if (r.kind === 'sheet') file = Object.assign(new File([''], r.name), { gsheets: r.sheets });
    else { const bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      let nm = r.name; if (/pdf/i.test(r.mime) && !/\.pdf$/i.test(nm)) nm += '.pdf'; else if (/sheet|excel/i.test(r.mime) && !/\.(xlsx|xlsm|xls)$/i.test(nm)) nm += '.xlsx'; else if (/csv/i.test(r.mime) && !/\.csv$/i.test(nm)) nm += '.csv'; else if (/text\/plain/i.test(r.mime) && !/\.txt$/i.test(nm)) nm += '.txt';
      file = new File([u8], nm, { type: r.mime }); }
    st.active = r.id;
    await loadDoc(file); if (T.doc) T.doc.driveUrl = url;
  } catch (e) { if (e.authError) { T.writeKey = ''; st.needKey = true; } set({ busy: '', msg: e.message }); }
}

/* ---------- v1.14.0 : fin d'analyse → format du Sheet ---------- */
// Ligne exportée entière, colonne A jusqu'à la dernière colonne du Sheet, dans le même ordre (colonnes masquées sur le site
// comprises). Une cellule à lien unique est copiée avec son lien (collage HTML, lien Excel) ; une cellule à plusieurs liens
// ne garde que son texte : signalé avant de coller.
const letter = c => { let s = ''; c += 1; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
function pasteSpan(ri) {
  const sh = sheet(), row = sh.rows[ri], n = Math.max(sh.headers.length, row.length), multi = [];
  for (let i = 0; i < n; i++) if (api.cellLinks(row, i).length > 1) multi.push(i);
  return { from: 0, to: n - 1, overLinks: multi };
}
function changesOf(ri) {
  const row = sheet().rows[ri];
  return [...T.orig].map(([k, old]) => { const [r, c] = k.split(':').map(Number); return { r, c, old, value: String(row[c] ?? '') }; })
    .filter(x => x.r === ri && x.old.trim() !== x.value.trim());
}
function endBlock(ri) {
  const esc = api.esc, sh = sheet(), sp = pasteSpan(ri), n = changesOf(ri).length, line = sh.rowNumbers?.[ri];
  return `<div class="set-end"><span class="kicker">Fin d’analyse</span>
    <p>${n ? `<b>${n}</b> valeur${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''} pour ce délégataire. ` : ''}Ligne au format du Sheet, à coller ${line ? `en <b>ligne ${line}</b>, ` : ''}<b>colonne ${letter(sp.from)}</b> (colonnes ${letter(sp.from)} à ${letter(sp.to)}).${sp.overLinks.length ? ` Attention : colonne ${sp.overLinks.map(letter).join(', ')} à plusieurs liens, seul le texte serait collé (la sauter ou la remettre ensuite).` : ''}</p>
    <div class="row"><button type="button" class="mini" data-copy-row>Copier pour le Sheet</button><button type="button" class="mini ghost" data-xlsx>Télécharger Excel</button><small>ou « Envoyer à la feuille » en bas pour écrire directement</small></div></div>`;
}
function rowCells(ri) {
  const sp = pasteSpan(ri), row = sheet().rows[ri], idx = Array.from({ length: sp.to - sp.from + 1 }, (_, k) => sp.from + k);
  return { sp, head: idx.map(i => sheet().headers[i] ?? ''), cells: idx.map(i => String(row[i] ?? '')),
    links: idx.map(i => { const l = api.cellLinks(row, i); return l.length === 1 ? l[0] : ''; }) };
}
async function copyRow(ri) {
  const { cells, links } = rowCells(ri), esc = api.esc;
  const tsv = cells.map(v => /[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join('\t');
  const html = `<table><tr>${cells.map((v, k) => `<td>${links[k] ? `<a href="${esc(links[k])}">${esc(v || links[k])}</a>` : esc(v).replace(/\n/g, '<br>')}</td>`).join('')}</tr></table>`;
  try {
    if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([tsv], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    else await navigator.clipboard.writeText(tsv);
    toastSet('Ligne copiée : la coller dans le Sheet sur la cellule indiquée.');
  } catch { toastSet('Copie refusée par le navigateur : utiliser « Télécharger Excel ».'); }
}
async function downloadXlsx(ri) {
  try {
    const X = await loadScript(SHEETJS, 'XLSX'), sh = sheet(), { sp, head, cells, links } = rowCells(ri), line = sh.rowNumbers?.[ri] || '';
    const wb = X.utils.book_new(), ws = X.utils.aoa_to_sheet([head, cells]);
    links.forEach((u, k) => { if (!u) return; const a = X.utils.encode_cell({ r: 1, c: k }); ws[a] = ws[a] || { t: 's', v: u }; ws[a].l = { Target: u }; });
    X.utils.book_append_sheet(wb, ws, 'Pour le Sheet');
    const ch = changesOf(ri);
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['Ligne du Sheet', 'Colonne', 'Intitulé', 'Avant', 'Après'],
      ...ch.map(x => [line, letter(x.c), sh.headers[x.c], x.old, x.value]),
      [], [`Coller la 2e ligne de l’onglet « Pour le Sheet » en ligne ${line}, colonne ${letter(sp.from)}.`], [T.doc?.ri === ri ? `Document analysé : ${T.doc.fileName}${T.doc.driveUrl ? ` (${T.doc.driveUrl})` : ''}` : '']]), 'Modifications');
    const safe = name(ri).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60);
    X.writeFile(wb, `Délégataire ${safe} - ligne ${line} - coller en ${letter(sp.from)}.xlsx`);
  } catch (e) { toastSet(e.message); }
}

/* ---------- v1.19.0 : clé d'écriture saisie une fois ---------- */
function keyScreen() {
  return `<div class="set-head"><h2>Mise à jour des délégataires</h2><button class="close" data-close type="button" aria-label="Fermer">×</button></div>
    <div class="set-key"><h3>Clé d’écriture</h3>
      <p>Saisie une seule fois : elle reste en mémoire de cet onglet (jusqu’à sa fermeture) pour « Envoyer à la feuille » et l’ouverture de liens Drive. Elle n’est transmise qu’au script Google du classeur.</p>
      <input type="password" data-wkey-first autocomplete="off" spellcheck="false" aria-label="Clé d’écriture">
      <p class="err" data-wkey-err role="alert">${api.esc(T.keyErr || '')}</p>
      <div class="row"><button type="button" class="ghost" data-wkey-skip>Continuer sans (consultation)</button><button type="button" class="btn" data-wkey-go>Valider</button></div></div>`;
}
async function checkKey() {
  const dlg = $('setDlg'), inp = dlg.querySelector('[data-wkey-first]'), err = dlg.querySelector('[data-wkey-err]'), go = dlg.querySelector('[data-wkey-go]');
  const k = (inp?.value || '').trim();
  if (k.length < 16) { err.textContent = 'Clé d’écriture trop courte.'; return; }
  go.disabled = true; err.textContent = 'Vérification…';
  try {
    const r = await bridge({ key: api.S.key, mode: 'checkwrite', writeKey: k }, 60000);
    if (!r.writeOk) throw new Error('Vérification impossible : pont Apps Script à redéployer.');
    T.writeKey = k; T.keyStep = false; T.keyErr = ''; if (T.drive) T.drive.needKey = false; draw();
  } catch (e) { err.textContent = e.message; go.disabled = false; inp.select(); }
}
