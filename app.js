import { EXEC_URL } from './config.js?v=1.1.0';
import { requestSheet } from './bridge.js?v=1.13.0';
import { findDelegataire, profilesAt, isIdf } from './match.js?v=1.2.0';
import { loadAnru, anruAt } from './anru.js?v=1.4.0';
import { createNational } from './national.js?v=1.20.1';
import { createFilters } from './filters.js?v=1.13.0';
import { initBailleurs } from './bailleurs.js?v=1.9.0';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const S = { key: '', sheet: null, bailleurs: null, loading: false, marker: null, seq: 0, last: null, anru: null, national: false, filtres: false };

/* ---------- Carte : Plan IGN (Géoplateforme), jusqu'au niveau de la rue ---------- */
const map = L.map('map', { zoomControl: false, minZoom: 5, maxZoom: 19 }).setView([46.6, 2.4], 6);
L.control.zoom({ position: 'bottomright' }).addTo(map);
// v1.7.2 : tuiles fiabilisées — une tuile en erreur (service IGN lent ou en défaut → « rectangle gris ») est redemandée
// jusqu'à 4 fois (0,4 s, 1,2 s, 2,5 s, 5 s) en alternant les points d'accès WMTS et TMS de la Géoplateforme.
const IGN_WMTS = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const IGN_TMS = 'https://data.geopf.fr/tms/1.0.0/GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2/{z}/{x}/{y}.png';
const RETRY_MS = [400, 1200, 2500, 5000];
const ReliableTiles = L.TileLayer.extend({
  createTile(coords, done) { const tile = L.TileLayer.prototype.createTile.call(this, coords, done); tile._coords = { ...coords }; tile._try = 0; return tile; },
  _tileOnError(done, tile, e) {
    const n = (tile._try || 0) + 1;
    if (n > RETRY_MS.length || !this._map) return L.TileLayer.prototype._tileOnError.call(this, done, tile, e);
    tile._try = n; this.retries = (this.retries || 0) + 1;
    setTimeout(() => { if (!this._map) return; const c = tile._coords;
      tile.src = L.Util.template(n % 2 ? IGN_TMS : IGN_WMTS, { x: c.x, y: c.y, z: c.z }) + (n % 2 ? '?' : '&') + 'essai=' + n; }, RETRY_MS[n - 1]);
  }
});
const baseLayer = new ReliableTiles(IGN_WMTS, { maxZoom: 19, keepBuffer: 4, updateWhenZooming: false, attribution: '© <a href="https://www.ign.fr/">IGN</a> – Géoplateforme' }).addTo(map);
// Clic droit (appui long sur mobile) : analyse du point.
map.on('contextmenu', e => analyze(e.latlng.lat, e.latlng.lng));

/* ---------- Quartiers ANRU (NPNRU) : couche affichée par défaut, masquable ---------- */
const ANRU_STYLE = { national: { color: '#C1440E', weight: 2, fillColor: '#C1440E', fillOpacity: .22 }, 'régional': { color: '#2563A8', weight: 2, dashArray: '5 4', fillColor: '#2563A8', fillOpacity: .15 } };
const anruLayer = L.featureGroup();
const anruLabel = `Quartiers ANRU (NPNRU)<span class="anru-key"><i class="nat"></i>intérêt national<i class="reg"></i>intérêt régional</span>`;
L.control.layers(null, { [anruLabel]: anruLayer }, { position: 'bottomleft', collapsed: false }).addTo(map);
anruLayer.addTo(map);
loadAnru().then(idx => {
  S.anru = idx; const renderer = L.canvas({ padding: .3 });
  // Périmètres à partir du zoom 11 ; en dessous (quartiers trop petits pour être vus), un point par quartier.
  const shapes = L.featureGroup(), dots = L.featureGroup();
  idx.quartiers.forEach(q => { const st = ANRU_STYLE[q.cat] || ANRU_STYLE.national;
    const tip = `<b>${esc(q.nom)}</b><br>${esc(q.qp)} · intérêt ${esc(q.cat)}<br><small>${esc(q.communes.map(c => c[1]).join(', '))}</small>`;
    L.polygon(q.rings, { ...st, renderer }).bindTooltip(tip, { sticky: true }).addTo(shapes);
    L.circleMarker([(q.bbox[0] + q.bbox[2]) / 2, (q.bbox[1] + q.bbox[3]) / 2], { renderer, radius: 4, color: st.color, weight: 1.5, fillColor: st.color, fillOpacity: .7 })
      .bindTooltip(tip).on('click', e => map.flyTo(e.latlng, 14, { duration: .8 })).addTo(dots); });
  const byZoom = () => { const near = map.getZoom() >= 11; anruLayer.removeLayer(near ? dots : shapes); anruLayer.addLayer(near ? shapes : dots); };
  map.on('zoomend', byZoom); byZoom();
  if (S.last && !$('side').hidden) analyze(...S.last);
}).catch(err => console.warn(err));

/* ---------- Données : classeur privé lu par le pont Apps Script ---------- */
function setDataState(text, kind = '') { const el = $('dataState'); el.textContent = text; el.className = 'data ' + kind; }
function askKey(msg = '') { if (!EXEC_URL) return; $('keyErr').textContent = msg; if (!$('keyDlg').open) $('keyDlg').showModal(); $('keyInput').focus(); }

/* v1.13.0 : barre de progression pendant le chargement. Le pont ne renvoie qu'une réponse : l'avancement est estimé
   d'après la durée du dernier chargement sur ce poste (seule cette durée est gardée), puis la barre se termine à la réception. */
const PROG_KEY = 'pierre.dureeChargement';
function progress() {
  let expected = 20000; try { expected = Math.min(90000, Math.max(3000, Number(localStorage.getItem(PROG_KEY)) || 20000)); } catch {}
  const box = $('keyProg'), fill = $('keyProgFill'), txt = $('keyProgTxt'), bar = box.firstElementChild, t0 = performance.now();
  let stage = 'Connexion au pont Google…', timer = null;
  const set = p => { fill.style.width = p + '%'; bar.setAttribute('aria-valuenow', String(Math.round(p))); };
  const tick = () => { const el = performance.now() - t0, p = 95 * (1 - Math.exp(-2.2 * el / expected)); set(p); txt.textContent = `${stage} ${Math.round(el / 1000)} s`; };
  box.hidden = false; box.classList.remove('done', 'fail'); set(0); tick(); timer = setInterval(tick, 200);
  return {
    stage: s => { stage = s; tick(); },
    end: ok => { clearInterval(timer); if (ok) { const d = performance.now() - t0; try { localStorage.setItem(PROG_KEY, String(Math.round(d))); } catch {} set(100); box.classList.add('done'); txt.textContent = `Chargé en ${Math.round(d / 1000)} s`; }
      else { box.classList.add('fail'); box.hidden = true; } }
  };
}

async function loadSheet() {
  S.loading = true; setDataState('Chargement des collectivités…'); $('keyOk').disabled = true;
  const prog = progress();
  try {
    const t0 = performance.now(), r = await requestSheet(EXEC_URL, S.key, 60000, st => { if (st === 'pret') prog.stage('Lecture du tableur…'); });
    // v1.12.0 : temps de chargement (pont v1.4 : détail par étape côté Google, ou « cache »).
    console.info('[délégataires] chargement', Math.round(performance.now() - t0), 'ms au total ; côté Google :', r.timing || '(pont antérieur à v1.4)');
    S.sheet = { headers: r.headers || [], rows: r.rows || [], links: Array.isArray(r.links) ? r.links : [], rowNumbers: Array.isArray(r.rowNumbers) ? r.rowNumbers : [], canWrite: !!r.canWrite, version: r.version || '' };
    // v1.9.0 : onglet BAILLEURS (pont v1.3) ; un pont plus ancien ne le transmet pas.
    S.bailleurs = r.bailleurs || { ok: false, error: 'Onglet BAILLEURS non transmis : pont Apps Script v1.3 à déployer.' };
    window.dispatchEvent(new CustomEvent('pierre:sheet'));
    prog.end(true); setDataState(`${S.sheet.rows.length} collectivités chargées`, 'ok'); setTimeout(() => { if ($('keyDlg').open) $('keyDlg').close(); $('keyProg').hidden = true; }, 450);
    if (S.last) analyze(...S.last);
    if (S.national) national.show(S.sheet).catch(err => setDataState(err.message, 'warn'));
    if (S.filtres) filtres.show(S.sheet).catch(err => setDataState(err.message, 'warn'));
    if (VIEWNAME === 'bailleurs') bailleurs.show();
  } catch (err) {
    prog.end(false); S.key = ''; setDataState('Collectivités non chargées', 'warn'); askKey(err.message);
  } finally { S.loading = false; $('keyOk').disabled = false; homeState(); }
}
$('keyForm').addEventListener('submit', e => { e.preventDefault(); S.key = $('keyInput').value.trim(); $('keyInput').value = ''; loadSheet(); });
$('keyLater').onclick = () => { $('keyDlg').close(); homeState(); };
if (EXEC_URL) { setDataState('Collectivités non chargées', 'warn'); askKey(); }
else setDataState('Source Google Sheet non configurée', 'warn');

/* ---------- v1.9.0 : écran d'accueil (tuiles Délégataires à la pierre / Bailleurs), adresse #carte / #bailleurs ---------- */
let VIEWNAME = 'accueil';
const national = createNational(map, esc);
const filtres = createFilters(map, esc, (h, i) => filterColumn(h, i));
// Filtres et National colorent les mêmes territoires : un seul des deux à la fois.
function setFiltres(v) { S.filtres = v; $('fltToggle').setAttribute('aria-pressed', String(v)); if (!v) return filtres.hide();
  if (S.national) { S.national = false; $('natToggle').setAttribute('aria-pressed', 'false'); national.hide(); }
  if (map.getZoom() > 7) map.flyTo([46.6, 2.4], 6, { duration: .6 });
  filtres.show(S.sheet).catch(err => { setFiltres(false); setDataState(err.message, 'warn'); }); }
const bailleurs = initBailleurs({ root: $('bview'), esc, getData: () => S.bailleurs });
function homeState() {
  const hs = $('homeState'), b = S.bailleurs;
  hs.textContent = !S.sheet ? 'Données non chargées : saisie de la clé d’accès nécessaire.' : `${S.sheet.rows.length} collectivités` + (b && b.ok !== false ? ` · ${(b.rows || []).length} lignes de bailleurs` : ' · bailleurs non transmis (pont v1.3 à déployer)');
  $('homeKey').hidden = !!S.sheet || !EXEC_URL;
}
function go(view, push = true) {
  VIEWNAME = ['carte', 'bailleurs', 'commerciaux'].includes(view) ? view : 'accueil';
  // v1.10.0 : « Commerciaux » = la même carte que « Délégataires à la pierre », sans le bouton National (vue nationale éteinte).
  const comm = VIEWNAME === 'commerciaux'; $('natToggle').hidden = comm; document.body.classList.toggle('v-commerciaux', comm);
  if (comm && S.national) { S.national = false; $('natToggle').setAttribute('aria-pressed', 'false'); national.hide(); }
  // v1.11.0 : filtres par colonne — carte « Délégataires à la pierre » uniquement.
  $('fltToggle').hidden = VIEWNAME !== 'carte'; if (VIEWNAME !== 'carte' && S.filtres) setFiltres(false);
  if ($('setBtn')) { $('setBtn').hidden = VIEWNAME !== 'carte'; if (VIEWNAME !== 'carte' && $('setDlg')?.open) $('setDlg').close(); }
  $('home').hidden = VIEWNAME !== 'accueil'; $('bview').hidden = VIEWNAME !== 'bailleurs';
  if (VIEWNAME !== 'bailleurs') bailleurs.hide();
  if (VIEWNAME === 'carte' || comm) map.invalidateSize();
  // v1.20.1 : la fiche ouverte suit la vue (Commerciaux = coches vertes seulement).
  if ((VIEWNAME === 'carte' || comm) && S.view && (!$('side').hidden || !$('pop').hidden)) openSide(render(...S.view));
  if (VIEWNAME === 'bailleurs') bailleurs.show();
  if (push) { const h = VIEWNAME === 'accueil' ? location.pathname + location.search : '#' + VIEWNAME; history.pushState(null, '', h); }
}
document.addEventListener('click', e => { const t = e.target.closest('[data-go]'); if (t) { e.preventDefault(); go(t.dataset.go); } });
window.addEventListener('popstate', () => go(location.hash.slice(1), false));
$('homeKey').onclick = () => askKey();
go(location.hash.slice(1), false); homeState();

/* ---------- v1.9.0 : bouton « National » (cliquable / décliquable) ---------- */
$('fltToggle').onclick = () => { if (!S.sheet) return askKey('Données nécessaires pour les filtres.'); setFiltres(!S.filtres); };
$('natToggle').onclick = async () => {
  if (!S.sheet) return askKey('Données nécessaires pour la vue nationale.');
  S.national = !S.national; $('natToggle').setAttribute('aria-pressed', String(S.national));
  if (S.national && S.filtres) setFiltres(false);
  if (!S.national) return national.hide();
  if (map.getZoom() > 7) map.flyTo([46.6, 2.4], 6, { duration: .6 });
  try { await national.show(S.sheet); } catch (err) { S.national = false; $('natToggle').setAttribute('aria-pressed', 'false'); setDataState(err.message, 'warn'); }
};

/* ---------- Analyse d'un point ---------- */
// Les services IGN renvoient parfois, au hasard, une page de métriques (« # HELP jvm… », code 200) au lieu du JSON :
// on vérifie la réponse et on relance jusqu'à 3 fois avant d'afficher une erreur lisible.
async function getJson(url, tries = 4) {
  let last = '';
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise(res => setTimeout(res, 250 * i));
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) { last = `code ${r.status}`; if (r.status < 500 && r.status !== 429) break; continue; }
      const txt = await r.text();
      try { return JSON.parse(txt); } catch { last = 'réponse illisible'; }
    } catch { last = 'réseau'; }
  }
  throw new Error(`Service IGN momentanément indisponible (${last}). Réessayez dans quelques secondes.`);
}
// Découpage administratif IGN (ADMIN EXPRESS) au point cliqué, sans géométrie : commune, EPCI, département.
async function adminAt(layer, props, lat, lon) {
  const u = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=ADMINEXPRESS-COG.LATEST:${layer}&outputFormat=application/json&count=1&propertyName=${props}&CQL_FILTER=INTERSECTS(geometrie,POINT(${lat} ${lon}))`;
  return (await getJson(u)).features?.[0]?.properties || null;
}

async function analyze(lat, lon, label = '') {
  const seq = ++S.seq; S.last = [lat, lon, label];
  if (S.marker) S.marker.setLatLng([lat, lon]); else S.marker = L.marker([lat, lon], { keyboard: false }).addTo(map);
  openSide('<p class="wait">Recherche de la commune…</p>');
  let commune, address = label;
  try {
    const [c, e, d, rev] = await Promise.all([
      adminAt('commune', 'nom_officiel,code_insee,code_insee_de_la_region', lat, lon),
      adminAt('epci', 'nom_officiel,code_siren', lat, lon),
      adminAt('departement', 'nom_officiel,code_insee', lat, lon),
      label ? null : getJson(`https://data.geopf.fr/geocodage/reverse?lon=${lon}&lat=${lat}&limit=1`).catch(() => null)
    ]);
    commune = c && { anru: anruAt(S.anru, lat, lon), nom: c.nom_officiel, code: c.code_insee, region: c.code_insee_de_la_region, epci: e && { nom: e.nom_officiel, code: e.code_siren }, departement: d && { nom: d.nom_officiel, code: d.code_insee } };
    address = address || rev?.features?.[0]?.properties?.label || '';
  } catch (err) { if (seq === S.seq) openSide(`<p class="err">${esc(err.message)}</p>`); return; }
  if (seq !== S.seq) return;
  if (!commune) return openSide(`<section class="card manager"><span class="kicker">Aides à la pierre</span><b>Hors de France</b><p>Aucune commune française à cet endroit.</p></section>`);
  S.view = [commune, address];
  openSide(render(commune, address));
}

// Colonnes du tableur non affichées dans la barre latérale : Criticité, Type de délégation, Années de début / fin de convention.
// v1.5.0 : masquées par intitulé seulement — l'ajout de la colonne C (liens) a décalé les lettres (F→G, M→N, N→O, O→P).
const HIDDEN_NAMES = /criticit|type\s+de\s+d[ée]l[ée]gation|ann[ée]e.*convention|convention.*ann[ée]e|d[ée]but.*convention|fin.*convention/i;
// v1.9.2 : jamais affichées (fiche, réglages) — NF + valorisé ; BD + valorisé en % ou = ; Démarche Bâtiment durable ; Performance globale ; BEE + en réno manquant.
const NEVER_SHOWN = [/\bnf\s*\+?\s*valoris/, /\bbd\s*\+?\s*valoris/, /demarche\s+batiment\s+durable/, /performance\s+globale/, /bee\s*\+?\s*(en\s+)?reno.*manquant/];
const neverShown = h => { const n = String(h || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); return NEVER_SHOWN.some(re => re.test(n)); };
const shownColumn = (h, i) => i > 0 && !HIDDEN_NAMES.test(String(h || '')) && !neverShown(h);
// v1.15.0 : Performance globale et BEE + en réno manquant restent hors de la fiche mais figurent dans les filtres couleur.
const FILTER_EXTRA = [/performance\s+globale/, /bee\s*\+?\s*(en\s+)?reno.*manquant/];
const filterColumn = (h, i) => shownColumn(h, i) || (i > 0 && FILTER_EXTRA.some(re => re.test(String(h || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim())));
// v1.5.0 : liens vers des documents (Salesforce, Google Drive…) — adresses fournies par le pont (v1.1) ou écrites en clair.
// Ouverts dans un nouvel onglet ; l'accès dépend des droits Salesforce / Drive de chaque utilisateur.
const linkLabel = u => { try { const h = new URL(u).hostname; return /salesforce|force\.com/i.test(h) ? 'Salesforce' : /drive\.google|docs\.google/i.test(h) ? 'Google Drive' : h.replace(/^www\./, ''); } catch { return 'Lien'; } };
const cellLinks = (row, i) => { const ri = S.sheet.rows.indexOf(row), fromBridge = S.sheet.links?.[ri]?.[i] || [];
  const inText = String(row[i] ?? '').match(/https?:\/\/[^\s<>"]+/gi) || [];
  return [...new Set([...fromBridge, ...inText])].filter(u => /^https?:\/\//i.test(u)); };
const YES = /^oui$/i, NO = /^non$/i;
// Profil Prestaterre et localisation repliés par défaut ; l'état ouvert / fermé est gardé pendant la session (mémoire de l'onglet).
// v1.6.1 : sans choix de l'utilisateur, localisation réduite ; en vue fenêtre, profil déplié seulement s'il en existe un.
const OPEN = {};
const fold = (key, title, summary, inner, cls = '', def = false) => `<details class="fold ${cls}" data-fold="${key}" ${(key in OPEN ? OPEN[key] : def) ? 'open' : ''}><summary><span class="fold-title">${title}</span>${summary ? `<span class="fold-sum">${summary}</span>` : ''}<i class="fold-ic" aria-hidden="true"></i></summary>${inner}</details>`;

function render(c, address) {
  const whereList = `<dl class="where">
    ${address ? `<dt>Adresse</dt><dd>${esc(address)}</dd>` : ''}
    <dt>Commune</dt><dd>${esc(c.nom)} <small>INSEE ${esc(c.code)}</small></dd>
    <dt>Intercommunalité</dt><dd>${c.epci ? `${esc(c.epci.nom)} <small>SIREN ${esc(c.epci.code)}</small>` : 'aucune'}</dd>
    <dt>Département</dt><dd>${c.departement ? `${esc(c.departement.nom)} (${esc(c.departement.code)})` : '—'}</dd>
    <dt>Quartier ANRU</dt><dd>${c.anru ? `${esc(c.anru.nom)} <small>${esc(c.anru.qp)}</small>` : S.anru ? 'non' : 'liste non chargée'}</dd></dl>`;
  const where = fold('where', 'Localisation', esc(c.nom), whereList, 'where-fold');
  const profiles = profilesAt(c);
  const anru = c.anru ? `<section class="card anru"><span class="kicker">Quartier ANRU</span><b>${esc(c.anru.nom)}</b><p>${esc(c.anru.qp)} · NPNRU, intérêt ${esc(c.anru.cat)}</p></section>` : '';
  const drihl = isIdf(c) ? `<section class="card drihl"><span class="kicker">Marges</span><b>DRIHL</b><p>En Île-de-France, les marges sont gérées par la DRIHL (Direction régionale et interdépartementale de l’hébergement et du logement).</p></section>` : '';
  const profile = `<section class="card profile">${fold('profile', 'Profil Prestaterre', profiles.length ? `${profiles.length} profil${profiles.length > 1 ? 's' : ''}` : 'aucun', profiles.length ? profiles.map(p => `<b>${esc(p.name)}</b><p>${esc(p.territory)}</p>`).join('') : '<p>Aucun profil territorial Prestaterre à cet endroit.</p>')}</section>`;
  if (!S.sheet) return `<section class="card manager"><span class="kicker">Aides à la pierre</span><b>Données non chargées</b><p>Saisie de la clé d’accès nécessaire pour afficher le gestionnaire des aides à la pierre.</p>
    ${EXEC_URL ? '<button type="button" class="btn" data-ask-key>Saisir la clé</button>' : ''}</section>${drihl}${anru}${profile}${where}`;
  const res = findDelegataire(S.sheet, { epci: c.epci, departement: c.departement });
  const HOW = { siren: 'SIREN de l’intercommunalité identique', exact: 'même nom que l’intercommunalité', approx: 'nom approché : à vérifier' };
  // v1.7.0 : fiche sur deux colonnes — à gauche le tableau Oui / Non ; à droite documents, profil, localisation,
  // DRIHL / ANRU puis un encart repliable (réduit par défaut) par information texte du tableur.
  const comm = VIEWNAME === 'commerciaux';
  const parts = ms => { const L = [], docs = [], infos = [];
    ms.forEach(m => { const trs = [];
      S.sheet.headers.forEach((h, i) => { if (!shownColumn(h, i)) return; const label = h || `Colonne ${i + 1}`, v = String(m.row[i] ?? '').trim(), links = cellLinks(m.row, i);
        if (links.length) { docs.push(...links.map(u => `<a class="doc" href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(label)} — ${esc(u)}">${esc(label)} <small>${esc(linkLabel(u))}</small><span aria-hidden="true">↗</span></a>`)); return; }
        if (!v) return;
        const th = `<th scope="row" title="${esc(label)}">${esc(label)}</th>`;
        // v1.20.1 : vue Commerciaux = seulement les mentions à Oui (coche verte) ; les « Non » ne sont pas affichés.
        if (YES.test(v)) trs.push(comm ? `<tr>${th}<td class="yn"><span class="ok" role="img" aria-label="Oui">✓</span></td></tr>` : `<tr>${th}<td class="yn"><span class="ok" role="img" aria-label="Oui">✓</span></td><td class="yn"></td></tr>`);
        else if (NO.test(v)) { if (!comm) trs.push(`<tr>${th}<td class="yn"></td><td class="yn"><span class="ko" role="img" aria-label="Non">✕</span></td></tr>`); }
        else infos.push(`<dt title="${esc(label)}">${esc(label)}${ms.length > 1 ? ` <small>${esc(m.name)}</small>` : ''}</dt><dd>${esc(v)}</dd>`); });
      if (trs.length) L.push(`${ms.length > 1 ? `<h3>${esc(m.name)}</h3>` : ''}<table class="yn-table${comm ? ' yn-oui' : ''}"><thead><tr><th></th><th scope="col">Oui</th>${comm ? '' : '<th scope="col">Non</th>'}</tr></thead><tbody>${trs.join('')}</tbody></table>`); });
    return { left: L.join(''), docs: docs.length ? `<div class="docs"><span class="kicker">Documents</span>${docs.join('')}<p class="docs-note">Documents internes Prestaterre · accès selon les droits Salesforce et Google Drive</p></div>` : '',
      // v1.7.1 : toutes les informations texte (BEE intégré dans les marges, date du dernier RDV, mise à jour des marges, date du document,
      // type d'organisme, région, n° et nom du département…) dans un seul encart « Informations complémentaires », réduit par défaut
      infos: infos.length ? `<section class="card info-card">${fold('infos', 'Informations complémentaires', `${infos.length} information${infos.length > 1 ? 's' : ''}`, `<dl class="info">${infos.join('')}</dl>`)}</section>` : '' }; };
  const card = (title, sub, ms, warn = '') => { const p = parts(ms);
    return `<section class="card manager"><span class="kicker">Gère les aides à la pierre</span><b>${esc(title)}</b><p>${sub}</p>${warn}</section>
      <div class="fiche"><div class="col-l">${p.left || `<p class="muted">${comm ? 'Aucune mention à Oui pour ce territoire.' : 'Aucune information Oui / Non pour ce territoire.'}</p>`}</div>
      <div class="col-r">${p.docs}${profile}${where}${drihl}${anru}${p.infos}</div></div>`; };
  if (res.level === 'inconnu') return card('Indéterminé', 'Ni intercommunalité ni département trouvé pour ce point.', []);
  if (res.level === 'ddt') return card(res.matches[0].name, 'État : pas de délégataire sur ce territoire.', res.matches);
  if (res.level === 'departement') return card(res.matches[0]?.name || `Département : ${c.departement.nom}`, `Délégation départementale (${esc(c.departement.code)}) : aucun délégataire intercommunal, pas de DDT active dans le tableur.`, res.matches);
  const approx = res.matches.every(m => m.how === 'approx');
  return card(res.matches.map(m => m.name).join(' · '), `Délégataire intercommunal · ${HOW[res.matches[0].how]}`, res.matches, approx ? '<p class="warn">Correspondance de nom approchée : à vérifier dans le tableur.</p>' : '');
}

// v1.6.0 (test) : fiche dans une grande fenêtre (toutes les infos sur un seul écran, tout déplié) au lieu du panneau de droite.
// Choix : ?vue=fenetre|panneau dans l'adresse, ou bouton « Fiche : … » (mémorisé dans ce navigateur). Par défaut : panneau.
let VIEW = (() => { const u = new URLSearchParams(location.search).get('vue'); if (u === 'fenetre' || u === 'panneau') return u; try { return localStorage.getItem('pierre.vue') === 'fenetre' ? 'fenetre' : 'panneau'; } catch { return 'panneau'; } })();
const viewBtn = $('viewToggle');
const showView = () => { viewBtn.textContent = VIEW === 'fenetre' ? 'Fiche : fenêtre' : 'Fiche : panneau'; viewBtn.setAttribute('aria-pressed', String(VIEW === 'fenetre')); };
showView();
viewBtn.onclick = () => { const wasOpen = !$('side').hidden || !$('pop').hidden, html = (VIEW === 'fenetre' ? $('popBody') : $('sideBody')).innerHTML;
  closeAll(); VIEW = VIEW === 'fenetre' ? 'panneau' : 'fenetre'; try { localStorage.setItem('pierre.vue', VIEW); } catch {} showView();
  if (wasOpen && S.last) analyze(...S.last); else if (wasOpen) openSide(html); };
// Garde le point visible à gauche de la fenêtre (la carte glisse si la fenêtre le recouvre).
function revealMarker() {
  if (VIEW !== 'fenetre' || $('pop').hidden || !S.marker) return;
  const r = $('pop').getBoundingClientRect(), p = map.latLngToContainerPoint(S.marker.getLatLng());
  if (r.width > innerWidth - 200) return; // petit écran : fenêtre pleine largeur
  const freeX = r.left / 2;
  if (p.x > r.left - 40) map.panBy([p.x - freeX, 0], { animate: true, duration: .5 });
}
function closeAll() { $('side').hidden = true; $('pop').hidden = true; document.body.classList.remove('side-open'); }
function openSide(html) {
  if (VIEW === 'fenetre') { $('popBody').innerHTML = html; $('side').hidden = true; $('pop').hidden = false; document.body.classList.remove('side-open'); requestAnimationFrame(revealMarker); return; }
  $('sideBody').innerHTML = html; $('side').hidden = false; $('pop').hidden = true; document.body.classList.add('side-open'); }
$('closePop').onclick = () => { $('pop').hidden = true; };
$('pop').addEventListener('click', e => { if (e.target.closest('[data-ask-key]')) askKey(); });
map.on('moveend', () => { if (VIEW === 'fenetre') revealMarker(); });
$('closeSide').onclick = () => { $('side').hidden = true; document.body.classList.remove('side-open'); };
$('side').addEventListener('click', e => { if (e.target.closest('[data-ask-key]')) askKey(); });
$('side').addEventListener('toggle', e => { const d = e.target.closest?.('[data-fold]'); if (d) OPEN[d.dataset.fold] = d.open; }, true);
document.addEventListener('keydown', e => { if (e.key !== 'Escape' || $('keyDlg').open || VIEWNAME !== 'carte') return; if (!$('pop').hidden) $('closePop').click(); else if (!$('side').hidden) $('closeSide').click(); });

/* ---------- Champ adresse (géocodage Géoplateforme) ---------- */
const q = $('q'), sugg = $('sugg'); let items = [], active = -1, timer = null, qseq = 0;
function showSugg(list) {
  items = list; active = -1; q.setAttribute('aria-expanded', String(!!list.length)); sugg.hidden = !list.length;
  sugg.innerHTML = list.map((f, i) => `<li role="option" id="s${i}" data-i="${i}">${esc(f.properties.label)}<small>${esc(f.properties.context || '')}</small></li>`).join('');
}
function pick(f) {
  const [lon, lat] = f.geometry.coordinates; const t = f.properties.type;
  q.value = f.properties.label; showSugg([]);
  map.flyTo([lat, lon], t === 'housenumber' ? 18 : t === 'street' ? 17 : 14, { duration: .8 });
  analyze(lat, lon, f.properties.label);
}
q.addEventListener('input', () => {
  clearTimeout(timer); const text = q.value.trim(); if (text.length < 3) return showSugg([]);
  timer = setTimeout(async () => { const n = ++qseq;
    try { const r = await getJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(text)}&limit=6&autocomplete=1`); if (n === qseq) showSugg(r.features || []); }
    catch { if (n === qseq) showSugg([]); } }, 250);
});
q.addEventListener('keydown', e => {
  if (!items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
    sugg.querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === active))); q.setAttribute('aria-activedescendant', 's' + active); }
  if (e.key === 'Escape') showSugg([]);
});
sugg.addEventListener('mousedown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(items[+li.dataset.i]); } });
$('searchForm').addEventListener('submit', async e => { e.preventDefault();
  if (items.length) return pick(items[Math.max(active, 0)]);
  const text = q.value.trim(); if (text.length < 3) return;
  try { const r = await getJson(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(text)}&limit=1`); if (r.features?.[0]) pick(r.features[0]); else openSide('<p class="err">Adresse introuvable.</p>'); }
  catch (err) { openSide(`<p class="err">${esc(err.message)}</p>`); }
});
q.addEventListener('blur', () => setTimeout(() => showSugg([]), 150));

// Tests locaux uniquement (127.0.0.1 / localhost) : rendu de la barre latérale avec des données fictives.
// v1.8.0 : page de test (/test/) — menu Paramètres (mise à jour des délégataires), chargé seulement là.
// refreshView réaffiche la fiche ouverte avec les valeurs modifiées (le site est mis à jour avant l'envoi à la feuille).
export const pierreApi = { S, esc, shownColumn, cellLinks, YES, NO, EXEC_URL, refreshView: () => { if (S.view && (!$('side').hidden || !$('pop').hidden)) openSide(render(...S.view)); } };
// v1.16.0 : menu Paramètres sur la page principale (carte « Délégataires à la pierre » seulement, comme les filtres).
import('./settings.js?v=1.19.1').then(m => { m.initSettings(pierreApi); const b = $('setBtn'); if (b) b.hidden = VIEWNAME !== 'carte'; }).catch(err => console.warn(err));
if (['127.0.0.1', 'localhost'].includes(location.hostname)) window.__pierre = { S, render, openSide, analyze, map, baseLayer, go, loadSheet, national, bailleurs };
