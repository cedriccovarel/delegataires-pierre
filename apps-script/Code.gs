/**
 * Délégataires des aides à la pierre — pont Google Apps Script (même principe que l'Observatoire).
 *
 * Le classeur reste privé. Le site ne lit les données que par le pont (HtmlService + google.script.run),
 * avec une clé d'accès vérifiée ici, côté serveur, à chaque requête.
 *
 * Propriétés du script (Paramètres du projet > Propriétés du script) :
 * - PIERRE_ALLOWED_ORIGINS : adresse(s) du site autorisées, séparées par des virgules,
 *   ex. https://cedriccovarel.github.io  (OBLIGATOIRE)
 * - PIERRE_ACCESS_KEY      : clé d'accès, 16 caractères minimum (OBLIGATOIRE). genererCleAcces() en crée une.
 * - PIERRE_SHEET_GID       : identifiant de l'onglet (« gid= » dans l'URL). Par défaut 1819788546.
 * - PIERRE_WRITE_KEY       : (v1.2, facultatif) clé d'ÉCRITURE, distincte de la clé de lecture, 16 caractères minimum.
 *   Sans elle, toute modification depuis le site est refusée. genererCleEcriture() en crée une.
 * Lancer configurerSecurite() pour vérifier la configuration.
 *
 * v1.3 : la lecture renvoie aussi l'onglet « BAILLEURS » (Département, Bailleur social, Contact(s)) pour la vue Bailleurs du site.
 * v1.4 : chargement accéléré.
 *   - Les adresses des liens posés sur un texte (lecture lente « texte enrichi ») ne sont cherchées que dans les colonnes à liens :
 *     colonne C, colonnes dont l'intitulé parle de lien / document / Salesforce / Drive / URL, et colonnes contenant une formule
 *     LIEN_HYPERTEXTE ou une adresse en clair. Propriété facultative PIERRE_LINK_COLUMNS (ex. « C,H ») pour en ajouter.
 *     Les VALEURS de toutes les colonnes restent lues en entier à chaque lecture.
 *   - Résultat gardé 5 min en mémoire (CacheService), vidé à chaque modification envoyée depuis le site.
 *     Une modification faite directement dans la feuille apparaît donc au plus tard 5 min après.
 *   - Temps de chaque étape renvoyé dans « timing » (affiché dans la console du navigateur).
 * v1.5 : lecture d'un document Google Drive pour la page de test (mode « drive »), clé d'ÉCRITURE obligatoire.
 *   - Lien de fichier : PDF, Excel, CSV, texte → contenu renvoyé (15 Mo au plus) ; Google Sheets → valeurs des onglets ;
 *     Google Docs → converti en PDF. Lien de dossier → liste des fichiers lisibles (100 au plus).
 *   - Le script lit Drive avec les droits de son propriétaire : la clé d'écriture limite cet accès aux personnes chargées
 *     des mises à jour. Au redéploiement, Google demande d'autoriser l'accès à Drive (à accepter une fois).
 * v1.6 : clé de lecture suffisante pour les dossiers / fichiers déjà liés dans le tableur (et leur contenu, 4 niveaux) ;
 *   les dossiers renvoient aussi leurs sous-dossiers ; fichier de plus de 15 Mo → identifiant pour l'aperçu Google Drive.
 * v1.7 : « Accès refusé : DriveApp » toléré — parent non partagé ignoré, élément illisible sauté, téléchargement bloqué →
 *   aperçu Google Drive, dossier illisible → vue dossier Google Drive ; le message indique l'étape et l'erreur Google.
 * v1.8 : mode « checkwrite » — vérifie la clé d'écriture saisie une fois à l'ouverture du menu Paramètres.
 * v1.9 : chaque cellule écrite séparément (un refus n'arrête plus les autres) ; refus par une règle de validation
 *   des données expliqué (colonne, cellule, valeurs acceptées) ; messages Google sans entités HTML (&#39;).
 */
const PIERRE = {
  VERSION: '1.9',
  DRIVE_MAX: 15 * 1024 * 1024,
  CACHE_S: 300,
  CACHE_KEY: 'pierre_data_v14',
  LINK_COLS: 'PIERRE_LINK_COLUMNS',
  BAILLEURS: 'BAILLEURS',
  DEFAULT_GID: '1819788546',
  MIN_KEY_LENGTH: 16,
  ORIGINS: 'PIERRE_ALLOWED_ORIGINS',
  KEY: 'PIERRE_ACCESS_KEY',
  GID: 'PIERRE_SHEET_GID',
  WRITE_KEY: 'PIERRE_WRITE_KEY',
  JOURNAL: 'JOURNAL_SITE'
};

function doGet(e) {
  const params = (e && e.parameter) || {};
  // Page du pont : aucune donnée ; chaque lecture passe par pierreBridgeRequest (clé vérifiée).
  if (String(params.bridge || '') === '1') return pierreBridgeHtml_(params);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, service: 'PIERRE', version: PIERRE.VERSION, protected: true }))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Appelée par google.script.run depuis le pont. */
function pierreBridgeRequest(params) {
  try {
    const access = pierreCheckAccess_(params || {});
    if (!access.ok) return { ok: false, authError: true, error: access.error };
    if (String(params.mode || '') === 'update') return pierreUpdate_(params);
    if (String(params.mode || '') === 'drive') return pierreDrive_(params);
    // v1.8 : vérification de la clé d'écriture (saisie une fois à l'ouverture de « Paramètres »)
    if (String(params.mode || '') === 'checkwrite') return pierreCheckWrite_(params) || { ok: true, writeOk: true };
    return pierreReadCached_();
  } catch (error) {
    return { ok: false, error: String(error && error.message ? error.message : error) };
  }
}

// v1.4 : lecture gardée en mémoire 5 min (données compressées, découpées en morceaux de 90 000 caractères : limite CacheService 100 Ko).
function pierreReadCached_() {
  const t0 = Date.now(), cache = CacheService.getScriptCache();
  try {
    const meta = cache.get(PIERRE.CACHE_KEY);
    if (meta) {
      const n = Number(meta), keys = []; for (let i = 0; i < n; i++) keys.push(PIERRE.CACHE_KEY + '_' + i);
      const got = cache.getAll(keys), parts = keys.map(function(k) { return got[k]; });
      if (parts.every(function(x) { return x != null; })) {
        const json = Utilities.unzip(Utilities.newBlob(Utilities.base64Decode(parts.join('')), 'application/zip'))[0].getDataAsString('UTF-8');
        const out = JSON.parse(json); out.timing = { cache: true, total: Date.now() - t0, lueA: out.readAt }; return out;
      }
    }
  } catch (e) {}
  const out = pierreReadSheet_();
  if (out && out.ok) try {
    const b64 = Utilities.base64Encode(Utilities.zip([Utilities.newBlob(JSON.stringify(out), 'application/json', 'd.json')]).getBytes()), map = {}, size = 90000;
    const n = Math.ceil(b64.length / size); for (let i = 0; i < n; i++) map[PIERRE.CACHE_KEY + '_' + i] = b64.slice(i * size, (i + 1) * size);
    if (n <= 80) { cache.putAll(map, PIERRE.CACHE_S); cache.put(PIERRE.CACHE_KEY, String(n), PIERRE.CACHE_S); }
  } catch (e) {}
  if (out && out.timing) out.timing.total = Date.now() - t0;
  return out;
}
function pierreClearCache_() { try { CacheService.getScriptCache().remove(PIERRE.CACHE_KEY); } catch (e) {} }

function pierreReadSheet_() {
  const T = { cache: false }, t0 = Date.now();
  const gid = pierreProp_(PIERRE.GID) || PIERRE.DEFAULT_GID;
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function(s) { return String(s.getSheetId()) === gid; })[0];
  if (!sheet) return { ok: false, error: 'Onglet introuvable (gid ' + gid + ') : propriété PIERRE_SHEET_GID à renseigner.' };
  const range = sheet.getDataRange(), values = range.getDisplayValues();
  const start = values.findIndex(function(r) { return r.some(function(c) { return String(c).trim(); }); });
  if (start < 0) return { ok: true, version: PIERRE.VERSION, sheet: sheet.getName(), headers: [], rows: [], links: [] };
  // V1.1 : adresses des liens (Salesforce, Google Drive…) — le texte affiché d'une cellule ne contient pas l'adresse
  // d'un lien posé sur un texte ni d'une formule LIEN_HYPERTEXTE / HYPERLINK. Seules les adresses http(s) sont transmises.
  T.valeurs = Date.now() - t0; let t1 = Date.now();
  // v1.4 : texte enrichi (lent) lu seulement pour les colonnes à liens ; formules lues partout (rapide).
  let formulas = null;
  try { formulas = range.getFormulas(); } catch (e) {}
  const nc = values[start].length, linkCols = {};
  linkCols[2] = true; // colonne C
  values[start].forEach(function(h, c) { if (/lien|document|doc\b|salesforce|drive|url|http/i.test(String(h))) linkCols[c] = true; });
  for (let r = start + 1; r < values.length; r++) for (let c = 0; c < nc; c++) {
    if (linkCols[c]) continue;
    if (/https?:\/\//i.test(String(values[r][c])) || (formulas && /HYPERLINK|LIEN_HYPERTEXTE/i.test(String(formulas[r][c])))) linkCols[c] = true;
  }
  String(pierreProp_(PIERRE.LINK_COLS) || '').split(/[,; ]+/).forEach(function(l) { l = l.trim().toUpperCase(); if (!/^[A-Z]{1,2}$/.test(l)) return;
    let n = 0; for (let i = 0; i < l.length; i++) n = n * 26 + (l.charCodeAt(i) - 64); linkCols[n - 1] = true; });
  const rich = {};
  Object.keys(linkCols).forEach(function(c) { c = Number(c); if (c >= nc) return;
    try { rich[c] = sheet.getRange(range.getRow(), range.getColumn() + c, values.length, 1).getRichTextValues(); } catch (e) {} });
  T.colonnesLiens = Object.keys(rich).map(function(c) { return pierreColLetter_(Number(c)); }).join(',');
  const linksAt = function(r, c) {
    const out = [];
    const add = function(u) { u = String(u || '').trim(); if (/^https?:\/\//i.test(u) && out.indexOf(u) < 0) out.push(u); };
    const rt = rich[c] && rich[c][r] && rich[c][r][0];
    if (rt) { add(rt.getLinkUrl()); rt.getRuns().forEach(function(run) { add(run.getLinkUrl()); }); }
    const f = formulas && formulas[r] && formulas[r][c];
    if (f) { const re = /(?:HYPERLINK|LIEN_HYPERTEXTE)\(\s*"([^"]+)"/gi; let m; while ((m = re.exec(f))) add(m[1]); }
    (String(values[r][c] || '').match(/https?:\/\/[^\s<>"]+/gi) || []).forEach(add);
    return out;
  };
  const kept = [];
  for (let r = start + 1; r < values.length; r++) if (String(values[r][0]).trim()) kept.push(r);
  const rows = kept.map(function(r) { return values[r]; });
  const links = kept.map(function(r) { const m = {}; let any = false; for (let c = 0; c < values[r].length; c++) { const l = linksAt(r, c); if (l.length) { m[c] = l; any = true; } } return any ? m : null; });
  T.liens = Date.now() - t1; t1 = Date.now();
  const bailleurs = pierreReadBailleurs_(); T.bailleurs = Date.now() - t1;
  return { ok: true, version: PIERRE.VERSION, timing: T, sheet: sheet.getName(), headers: values[start], rows: rows, links: links, bailleurs: bailleurs,
    rowNumbers: kept.map(function(r) { return r + 1; }), headerRow: start + 1, canWrite: !!pierreProp_(PIERRE.WRITE_KEY), readAt: new Date().toISOString() };
}

// v1.3 : onglet « BAILLEURS » (nom sans tenir compte de la casse ni des espaces) ; lignes non vides, valeurs affichées.
// Les cellules fusionnées (département sur plusieurs lignes) sont complétées par le site.
function pierreColLetter_(c) { let s = ''; c += 1; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }

function pierreReadBailleurs_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(function(s) { return s.getName().trim().toUpperCase() === PIERRE.BAILLEURS; })[0];
  if (!sheet) return { ok: false, error: 'Onglet « ' + PIERRE.BAILLEURS + ' » introuvable dans le classeur.' };
  const values = sheet.getDataRange().getDisplayValues();
  const start = values.findIndex(function(r) { return r.some(function(c) { return String(c).trim(); }); });
  if (start < 0) return { ok: true, headers: [], rows: [] };
  return { ok: true, sheet: sheet.getName(), headers: values[start],
    rows: values.slice(start + 1).filter(function(r) { return r.some(function(c) { return String(c).trim(); }); }) };
}

// v1.2 : mise à jour depuis la page de test (menu Paramètres). Clé d'écriture distincte obligatoire.
// Chaque modification vérifie l'intitulé de colonne et l'ancienne valeur (sinon « conflit », rien n'est écrit pour cette cellule),
// puis est journalisée dans l'onglet JOURNAL_SITE (date, ligne, délégataire, colonne, ancienne → nouvelle valeur, source).
// Contrôle de la clé d'écriture (mise à jour de la feuille, lecture Drive). Renvoie null si la clé est bonne.
function pierreCheckWrite_(params) {
  const wk = pierreProp_(PIERRE.WRITE_KEY);
  if (!wk || wk.length < PIERRE.MIN_KEY_LENGTH) return { ok: false, error: 'Écriture non activée : propriété PIERRE_WRITE_KEY absente dans Apps Script.' };
  const cache = CacheService.getScriptCache(), fails = Number(cache.get('pierre_wfails') || 0);
  if (fails >= 10) return { ok: false, authError: true, error: 'Trop de tentatives avec une clé d’écriture invalide : nouvel essai possible dans quelques minutes.' };
  if (!pierreSafeEqual_(params.writeKey, wk)) { cache.put('pierre_wfails', String(fails + 1), 600); return { ok: false, authError: true, error: 'Clé d’écriture absente ou invalide.' }; }
  return null;
}

// v1.5 : document Google Drive (lien de fichier ou de dossier) pour l'analyse et le lecteur du menu Paramètres.
// v1.6 : clé de LECTURE suffisante pour un dossier / fichier déjà lié dans le tableur (ou contenu dans un dossier lié,
// jusqu'à 4 niveaux) ; tout autre lien demande la clé d'écriture. Les dossiers listent aussi leurs sous-dossiers.
function pierreDriveId_(u) {
  u = String(u || '');
  const m = u.match(/\/(?:d|folders)\/([A-Za-z0-9_-]{15,})/) || u.match(/[?&]id=([A-Za-z0-9_-]{15,})/) || u.match(/^([A-Za-z0-9_-]{15,})$/);
  return m ? m[1] : '';
}
function pierreSheetDriveIds_() {
  const d = pierreReadCached_(), ids = {};
  const add = function(u) { const x = pierreDriveId_(u); if (x) ids[x] = true; };
  (d.links || []).forEach(function(m) { if (m) Object.keys(m).forEach(function(c) { (m[c] || []).forEach(add); }); });
  (d.rows || []).forEach(function(r) { r.forEach(function(v) { (String(v).match(/https?:\/\/[^\s<>"]+/gi) || []).forEach(add); }); });
  return ids;
}
// v1.7 : un dossier parent non partagé avec le compte du script (« Accès refusé : DriveApp ») est ignoré.
function pierreInLinked_(item, ids, depth) {
  try { if (ids[item.getId()]) return true; } catch (e) { return false; }
  if (depth <= 0) return false;
  try { const it = item.getParents(); while (it.hasNext()) if (pierreInLinked_(it.next(), ids, depth - 1)) return true; } catch (e) {}
  return false;
}
function pierreUnescape_(t) { return String(t).replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); }
// v1.9 : refus du Sheet (règle de validation des données) expliqué avec la colonne et la cellule.
function pierreWriteErr_(e, cell, header) {
  const raw = pierreUnescape_(String(e && e.message ? e.message : e).replace(/^Exception:\s*/, '')), a1 = cell.getA1Notation(), letter = a1.replace(/\d+$/, '');
  let allowed = '';
  try { const rule = cell.getDataValidation(); if (rule && rule.getCriteriaType() === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) allowed = (rule.getCriteriaValues()[0] || []).join(', '); } catch (e2) {}
  if (allowed || /validation/i.test(raw)) return 'La colonne « ' + header + ' » (' + letter + ') a une règle de validation des données dans le Sheet' + (allowed ? ' (valeurs acceptées : ' + allowed + ')' : '') + ' : la cellule ' + a1 + ' refuse cette valeur. Retirez la règle sur la colonne ' + letter + ' (Données → Validation des données) puis renvoyez.';
  return 'Écriture refusée par le Sheet en ' + a1 + ' : ' + raw.slice(0, 200);
}
function pierreErr_(e) { return pierreUnescape_(e && e.message ? e.message : e).replace(/^Exception:\s*/, '').slice(0, 160); }
function pierreDrive_(params) {
  const url = String(params.url || '').trim(), id = pierreDriveId_(url);
  if (!id) return { ok: false, error: 'Lien Google Drive non reconnu (lien de fichier ou de dossier attendu).' };
  let folder = null, file = null;
  if (/\/folders\//.test(url)) { try { folder = DriveApp.getFolderById(id); } catch (e) {} }
  else { try { file = DriveApp.getFileById(id); } catch (e) { try { folder = DriveApp.getFolderById(id); } catch (e2) {} } }
  if (!folder && !file) return { ok: false, error: 'Lien introuvable ou non partagé avec le compte du script (' + Session.getEffectiveUser().getEmail().replace(/^[^@]*/, '…') + ').' };
  if (!pierreInLinked_(folder || file, pierreSheetDriveIds_(), 4)) {
    if (!String(params.writeKey || '')) return { ok: true, needWrite: true, error: 'Lien absent du tableur : clé d’écriture nécessaire pour l’ouvrir.' };
    const refused = pierreCheckWrite_(params); if (refused) return refused;
  }
  const READABLE = /pdf|spreadsheet|excel|sheet|csv|text\/plain|document/i;
  if (folder) {
    // v1.7 : liste tolérante — un élément illisible est sauté ; dossier entier illisible → vue dossier Google Drive sur le site.
    const files = [], folders = []; let name = '', skipped = 0;
    try { name = folder.getName(); } catch (e) {}
    try {
      const it = folder.getFiles();
      while (it.hasNext() && files.length < 100) { try { const f = it.next(), mt = f.getMimeType();
        if (READABLE.test(mt)) files.push({ id: f.getId(), name: f.getName(), mime: mt, size: f.getSize(), updated: f.getLastUpdated().toISOString() }); } catch (e) { skipped++; } }
      const fit = folder.getFolders();
      while (fit.hasNext() && folders.length < 50) { try { const f = fit.next(); folders.push({ id: f.getId(), name: f.getName() }); } catch (e) { skipped++; } }
    } catch (e) {
      if (!files.length && !folders.length) return { ok: true, embed: true, folderId: id, folder: name || 'Dossier Drive', error: 'Contenu du dossier non lisible par le script (' + pierreErr_(e) + ') : affichage par Google Drive.' };
    }
    files.sort(function(a, b) { return b.updated < a.updated ? -1 : 1; });
    folders.sort(function(a, b) { return a.name.localeCompare(b.name, 'fr'); });
    return { ok: true, folderId: id, folder: name || 'Dossier Drive', files: files, folders: folders, skipped: skipped };
  }
  let mime = '', name = '';
  try { mime = file.getMimeType(); name = file.getName(); } catch (e) { return { ok: true, tooBig: true, id: id, name: 'Document Drive', error: 'Document non lisible par le script (' + pierreErr_(e) + ') : aperçu Google Drive, sans analyse.' }; }
  if (mime === MimeType.GOOGLE_SHEETS) {
    let ss; try { ss = SpreadsheetApp.openById(id); } catch (e) { return { ok: true, tooBig: true, id: id, name: name, error: 'Google Sheets non lisible par le script (' + pierreErr_(e) + ') : aperçu Google Drive, sans analyse.' }; }
    return { ok: true, id: id, name: name, kind: 'sheet', sheets: ss.getSheets().map(function(sh) {
      const v = sh.getLastRow() ? sh.getRange(1, 1, Math.min(sh.getLastRow(), 3000), Math.max(1, Math.min(sh.getLastColumn(), 80))).getDisplayValues() : [];
      return { name: sh.getName(), rows: v };
    }) };
  }
  let blob, outName = name, bytes;
  if (!READABLE.test(mime)) return { ok: false, error: 'Format non pris en charge (' + mime + ') : PDF, Excel, CSV, texte, Google Sheets ou Google Docs.' };
  // v1.7 : téléchargement bloqué (partage « lecteurs ne peuvent pas télécharger ») → aperçu Google Drive dans le site.
  try { if (mime === MimeType.GOOGLE_DOCS) { blob = file.getAs(MimeType.PDF); outName = name + '.pdf'; } else blob = file.getBlob(); bytes = blob.getBytes(); }
  catch (e) { return { ok: true, tooBig: true, id: id, name: name, error: 'Téléchargement refusé par Google Drive (' + pierreErr_(e) + ') : aperçu Google Drive, sans analyse.' }; }
  // trop lourd pour le pont : le site affiche l'aperçu Google Drive (lecture seule, sans analyse)
  if (bytes.length > PIERRE.DRIVE_MAX) return { ok: true, tooBig: true, id: id, name: outName, error: 'Fichier lourd (' + Math.round(bytes.length / 1048576) + ' Mo) : aperçu Google Drive, sans analyse automatique.' };
  return { ok: true, id: id, name: outName, mime: blob.getContentType(), b64: Utilities.base64Encode(bytes) };
}

function pierreUpdate_(params) {
  const refused = pierreCheckWrite_(params); if (refused) return refused;
  const changes = Array.isArray(params.changes) ? params.changes.slice(0, 500) : [];
  if (!changes.length) return { ok: false, error: 'Aucune modification à enregistrer.' };
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const gid = pierreProp_(PIERRE.GID) || PIERRE.DEFAULT_GID, ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheets().filter(function(s) { return String(s.getSheetId()) === gid; })[0];
    if (!sheet) return { ok: false, error: 'Onglet introuvable (gid ' + gid + ').' };
    const values = sheet.getDataRange().getDisplayValues();
    const start = values.findIndex(function(r) { return r.some(function(c) { return String(c).trim(); }); });
    const headers = values[start] || [];
    let journal = ss.getSheetByName(PIERRE.JOURNAL);
    if (!journal) { journal = ss.insertSheet(PIERRE.JOURNAL); journal.appendRow(['Date', 'Ligne', 'Délégataire', 'Colonne', 'Ancienne valeur', 'Nouvelle valeur', 'Source']); }
    const source = String(params.source || 'Site délégataires (page de test)').slice(0, 200), now = new Date();
    const results = changes.map(function(ch) {
      const row = Number(ch.row), col = Number(ch.col), header = String(ch.header || ''), oldV = String(ch.old == null ? '' : ch.old), newV = String(ch.value == null ? '' : ch.value).slice(0, 5000);
      if (!(row > start + 1 && row <= values.length) || !(col >= 1 && col < headers.length)) return { row: row, col: col, ok: false, error: 'Cellule hors du tableau.' };
      if (String(headers[col]).trim() !== header.trim()) return { row: row, col: col, ok: false, error: 'Colonne déplacée ou renommée (« ' + headers[col] + ' »).' };
      const cur = String(values[row - 1][col]);
      if (cur.trim() !== oldV.trim()) return { row: row, col: col, ok: false, conflict: true, current: cur, error: 'Valeur modifiée dans la feuille depuis la lecture.' };
      const v = /^[=+@]/.test(newV) ? "'" + newV : newV; // jamais de formule
      const cell = sheet.getRange(row, col + 1);
      try { cell.setValue(v); } catch (e) { return { row: row, col: col, ok: false, error: pierreWriteErr_(e, cell, header) }; }
      journal.appendRow([now, row, String(values[row - 1][0]), header, cur, newV, source]);
      return { row: row, col: col, ok: true };
    });
    SpreadsheetApp.flush(); pierreClearCache_();
    return { ok: true, results: results, written: results.filter(function(r) { return r.ok; }).length };
  } finally { lock.releaseLock(); }
}

/** À lancer une fois depuis l'éditeur : crée la clé d'écriture (affichée une seule fois dans le journal d'exécution). */
function genererCleEcriture() {
  const key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty(PIERRE.WRITE_KEY, key);
  Logger.log('Clé d’écriture créée (à conserver, ne pas diffuser) : ' + key);
}

function pierreProp_(name) {
  try { return String(PropertiesService.getScriptProperties().getProperty(name) || '').trim(); } catch (e) { return ''; }
}

function pierreAllowedOrigins_() {
  return pierreProp_(PIERRE.ORIGINS).split(/[\s,;]+/).map(function(v) { return v.replace(/\/+$/, ''); })
    .filter(function(v) { return /^https?:\/\/[^\/\s]+$/i.test(v); });
}

function pierreSafeEqual_(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Clé obligatoire, jamais journalisée ; 30 échecs en 10 minutes bloquent les essais.
function pierreCheckAccess_(params) {
  const expected = pierreProp_(PIERRE.KEY);
  if (!expected || expected.length < PIERRE.MIN_KEY_LENGTH) return { ok: false, error: 'Clé PIERRE_ACCESS_KEY absente ou trop courte dans Apps Script : lecture refusée.' };
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('pierre_fails') || 0);
  if (fails >= 30) return { ok: false, error: 'Trop de tentatives avec une clé invalide : nouvel essai possible dans quelques minutes.' };
  if (pierreSafeEqual_(params.key, expected)) return { ok: true };
  cache.put('pierre_fails', String(fails + 1), 600);
  return { ok: false, error: "Clé d'accès absente ou invalide." };
}

function pierreBridgeHtml_(params) {
  const token = String(params.bridgeToken || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
  const allowed = JSON.stringify(pierreAllowedOrigins_()).replace(/</g, '\\u003c');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"></head><body>
<script>
(function(){
  var TOKEN = '${token}', ALLOWED = ${allowed}, PEER = null, PEER_ORIGIN = '';
  // Envois toujours ciblés sur une origine précise, jamais vers « * ».
  function send(t, p, o){ try { if (t && t !== window && o) t.postMessage(p, o); } catch(e) {} }
  function ready(t){ for (var i = 0; i < ALLOWED.length; i++) send(t, {type:'PIERRE_BRIDGE_READY', token:TOKEN}, ALLOWED[i]); }
  window.addEventListener('message', function(event){
    var msg = event.data || {};
    if (!TOKEN || msg.token !== TOKEN) return;
    if (ALLOWED.indexOf(event.origin) < 0) {
      var refusal = ALLOWED.length ? 'Site non autorisé par le script : ' + event.origin + '. Adresse à ajouter dans PIERRE_ALLOWED_ORIGINS.' : 'PIERRE_ALLOWED_ORIGINS non configurée : le pont refuse de transmettre les données.';
      if (msg.type === 'PIERRE_BRIDGE_HELLO') send(event.source, {type:'PIERRE_BRIDGE_READY', token:TOKEN, refused:true, error:refusal}, event.origin);
      return;
    }
    if (!PEER) { PEER = event.source; PEER_ORIGIN = event.origin; }
    if (event.source !== PEER || event.origin !== PEER_ORIGIN) return;
    if (msg.type === 'PIERRE_BRIDGE_HELLO') return send(PEER, {type:'PIERRE_BRIDGE_READY', token:TOKEN}, PEER_ORIGIN);
    if (msg.type !== 'PIERRE_BRIDGE_REQUEST' || !msg.id) return;
    google.script.run
      .withSuccessHandler(function(payload){ send(PEER, {type:'PIERRE_BRIDGE_RESPONSE', id:msg.id, payload:payload, token:TOKEN}, PEER_ORIGIN); })
      .withFailureHandler(function(err){ send(PEER, {type:'PIERRE_BRIDGE_RESPONSE', id:msg.id, error:String(err && err.message || err), token:TOKEN}, PEER_ORIGIN); })
      .pierreBridgeRequest(msg.params || {});
  });
  try { if (window.top !== window) ready(window.top); } catch(e) {}
  try { ready(parent); } catch(e) {}
})();
</script></body></html>`;
  return HtmlService.createHtmlOutput(html).setTitle('Pont délégataires').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** À lancer une fois depuis l'éditeur : affiche la configuration (jamais la clé). */
function configurerSecurite() {
  const origins = pierreAllowedOrigins_(), key = pierreProp_(PIERRE.KEY), gid = pierreProp_(PIERRE.GID) || PIERRE.DEFAULT_GID;
  Logger.log('Sites autorisés : ' + (origins.length ? origins.join(', ') : 'AUCUN — le pont refusera tout'));
  Logger.log('Clé d’accès : ' + (!key ? 'NON CONFIGURÉE' : key.length < PIERRE.MIN_KEY_LENGTH ? 'TROP COURTE' : 'configurée (' + key.length + ' caractères)'));
  const r = pierreReadSheet_();
  Logger.log('Onglet gid ' + gid + ' : ' + (r.ok ? '« ' + r.sheet + ' », ' + r.rows.length + ' délégataire(s), colonne A = « ' + (r.headers[0] || '') + ' »' : r.error));
  const b = pierreReadBailleurs_();
  Logger.log('Onglet BAILLEURS : ' + (b.ok ? b.rows.length + ' ligne(s), colonnes : ' + b.headers.join(' | ') : b.error));
}

/** Crée une clé aléatoire de 40 caractères si aucune n'existe ; la lire ensuite dans les propriétés du script. */
function genererCleAcces() {
  // Appelable par google.script.run : ne remplace jamais une clé existante (la changer à la main pour révoquer).
  if (pierreProp_(PIERRE.KEY)) { Logger.log('Une clé existe déjà : la modifier dans les propriétés du script pour la changer.'); return; }
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid() + Date.now())
    .concat(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Math.random()));
  let out = '';
  bytes.slice(0, 40).forEach(function(b) { out += alphabet.charAt(((b % 256) + 256) % alphabet.length); });
  PropertiesService.getScriptProperties().setProperty(PIERRE.KEY, out);
  Logger.log('Clé enregistrée dans PIERRE_ACCESS_KEY (40 caractères) : à consulter dans les propriétés du script.');
}
