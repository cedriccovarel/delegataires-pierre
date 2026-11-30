// v1.9.0 — vue « Bailleurs » : onglet BAILLEURS du classeur (Département | Bailleur social | Contact(s)), transmis par le pont v1.3.
// Carte blanche des départements : blanc = aucun bailleur ; vert clair = bailleur(s) cité(s) ; vert foncé = bailleur(s) ET contact(s).
// Clic sur un département → fenêtre avec les logos des bailleurs ; clic sur un bailleur → ses contacts (ou « Pas de contact »).
// Logos cherchés sur internet à partir du NOM seulement (jamais les contacts) : colonne « Logo » / « Site » si elle existe,
// sinon liste de sites connus ci-dessous, sinon Wikidata (logo ou site officiel) ; à défaut, initiales.
import { norm } from './match.js?v=1.2.0';

/* ---------- Lecture de l'onglet ---------- */
const DOM_CODES = ['971', '972', '973', '974', '976'];
export function deptIndex(features) {
  const codes = new Set(features.map(f => f.properties.code)), names = features.map(f => [norm(f.properties.nom), f.properties.code]).sort((a, b) => b[0].length - a[0].length);
  return { codes, names };
}
// « 75 », « 75 - Paris », « Paris (75) », « 2A », « 1 », « Corse-du-Sud », « 92, 93 et 94 » → codes INSEE.
export function deptCodes(cell, idx) {
  const raw = String(cell ?? ''), out = [];
  for (const m of raw.matchAll(/(?:^|[^0-9a-z])(2a|2b|97[1-6]|\d{1,2})(?![0-9a-z])/gi)) { const c = m[1].toUpperCase().padStart(2, '0'); if (idx.codes.has(c) && !out.includes(c)) out.push(c); }
  if (out.length) return out;
  let n = ` ${norm(raw)} `;
  for (const [name, code] of idx.names) if (n.includes(` ${name} `)) { out.push(code); n = n.replace(` ${name} `, ' '); } // le nom le plus long d'abord (« haute loire » avant « loire »)
  return out;
}
const splitNames = v => String(v ?? '').split(/\n|;|•|,|\s\/\s/).map(s => s.replace(/^[\s\-–*·]+|\s+$/g, '')).filter(Boolean);
const splitLines = v => String(v ?? '').split(/\n|;/).map(s => s.trim()).filter(Boolean);

// Résultat : Map code → { bailleurs: Map clé → {name, contacts[], shared[], logo, site} } + lignes sans département reconnu.
export function parseBailleurs(data, idx) {
  const h = (data?.headers || []).map(norm), col = re => h.findIndex(x => re.test(x));
  const c = { dep: col(/departement|^dpt|^dep\b/), bail: col(/bailleur/), contact: col(/contact/), logo: col(/logo/), site: col(/\bsite\b|\bweb\b|\burl\b/) };
  if (c.dep < 0) c.dep = 0; if (c.bail < 0) c.bail = 1; if (c.contact < 0) c.contact = 2;
  const byDept = new Map(), unknown = []; let lastDep = '';
  for (const row of data?.rows || []) {
    const depCell = String(row[c.dep] ?? '').trim() || lastDep; lastDep = depCell; // cellules fusionnées : département de la ligne précédente
    const names = splitNames(row[c.bail]); if (!names.length) continue;
    const codes = deptCodes(depCell, idx); if (!codes.length) { unknown.push(depCell || '(vide)'); continue; }
    const contacts = splitLines(row[c.contact]);
    for (const code of codes) {
      if (!byDept.has(code)) byDept.set(code, { bailleurs: new Map() });
      for (const name of names) { const k = norm(name), m = byDept.get(code).bailleurs;
        if (!m.has(k)) m.set(k, { name, contacts: [], shared: [], logo: '', site: '' });
        const b = m.get(k);
        for (const ct of contacts) if (!b.contacts.includes(ct)) b.contacts.push(ct);
        if (names.length > 1 && contacts.length) names.filter(x => x !== name && !b.shared.includes(x)).forEach(x => b.shared.push(x));
        if (c.logo >= 0 && /^https?:\/\//i.test(row[c.logo] || '')) b.logo = row[c.logo].trim();
        if (c.site >= 0 && row[c.site]) b.site = String(row[c.site]).trim(); }
    }
  }
  for (const v of byDept.values()) v.level = [...v.bailleurs.values()].some(b => b.contacts.length) ? 'contact' : 'bailleur';
  return { byDept, unknown, cols: c };
}

/* ---------- Logos ---------- */
// Sites officiels connus (nom normalisé contenu dans le nom du bailleur → domaine). Liste complétable.
const KNOWN = [
  ['cdc habitat', 'cdc-habitat.fr'], ['immobiliere 3f', 'groupe3f.fr'], ['groupe 3f', 'groupe3f.fr'], ['paris habitat', 'parishabitat.fr'],
  ['icf habitat', 'icfhabitat.fr'], ['vilogia', 'vilogia.fr'], ['seqens', 'seqens.fr'], ['batigere', 'batigere.fr'], ['valophis', 'valophis.fr'],
  ['erilia', 'erilia.fr'], ['domofrance', 'domofrance.fr'], ['emmaus habitat', 'emmaus-habitat.fr'], ['elogie', 'elogie-siemp.paris'], ['rivp', 'rivp.fr'],
  ['lille metropole habitat', 'lmh.fr'], ['partenord', 'partenordhabitat.fr'], ['maisons cites', 'maisonsetcites.fr'], ['sia habitat', 'sia-habitat.com'],
  ['lyon metropole habitat', 'lmhabitat.fr'], ['grand lyon habitat', 'grandlyonhabitat.fr'], ['est metropole habitat', 'est-metropole-habitat.fr'],
  ['alliade', 'alliadehabitat.com'], ['toulouse metropole habitat', 'toulouse-metropole-habitat.fr'], ['promologis', 'promologis.fr'],
  ['aquitanis', 'aquitanis.fr'], ['gironde habitat', 'gironde-habitat.fr'], ['clairsienne', 'clairsienne.fr'], ['mesolia', 'mesolia.fr'],
  ['nantes metropole habitat', 'nmh.fr'], ['podeliha', 'podeliha.fr'], ['archipel habitat', 'archipel-habitat.fr'], ['neotoa', 'neotoa.fr'],
  ['aiguillon', 'aiguillon-construction.fr'], ['habitat 76', 'habitat76.fr'], ['rouen habitat', 'rouenhabitat.fr'], ['neolia', 'neolia.fr'],
  ['seine saint denis habitat', 'seinesaintdenishabitat.fr'], ['plaine commune habitat', 'plainecommunehabitat.fr'], ['hauts de seine habitat', 'hautsdeseinehabitat.fr'],
  ['in li', 'inli.fr'], ['action logement', 'actionlogement.fr'], ['13 habitat', '13habitat.fr'], ['logirem', 'logirem.fr'], ['unicil', 'unicil.fr'],
  ['cote d azur habitat', 'cotedazur-habitat.fr'], ['dynacite', 'dynacite.fr'], ['semcoda', 'semcoda.com'], ['haute savoie habitat', 'hautesavoiehabitat.fr'],
  ['halpades', 'halpades.fr'], ['actis', 'actis.fr'], ['ophea', 'ophea.fr'], ['vosgelis', 'vosgelis.fr'], ['meurthe et moselle habitat', 'mmh.fr'],
  ['reims habitat', 'reims-habitat.fr'], ['plurial novilia', 'plurial-novilia.fr'], ['tours habitat', 'tours-habitat.fr'], ['ophis', 'ophis.fr'],
  ['auvergne habitat', 'auvergnehabitat.fr'], ['acm habitat', 'acmhabitat.fr'], ['polylogis', 'polylogis.fr'], ['logirep', 'polylogis.fr'],
  ['1001 vies habitat', '1001vieshabitat.fr'], ['les residences yvelines essonne', 'lesresidences.fr'], ['efidis', 'cdc-habitat.fr'],
];
const domainOf = u => { try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname; } catch { return ''; } };
const favicon = d => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=128`;
const LOGO_KEY = 'pierre.logos.v1';
let cache = (() => { try { return JSON.parse(localStorage.getItem(LOGO_KEY) || '{}'); } catch { return {}; } })();
const save = () => { try { localStorage.setItem(LOGO_KEY, JSON.stringify(cache)); } catch {} };
const SOCIAL = /logement|habitat|hlm|bailleur|social|immobili|office public|oph|esh|entreprise sociale|cooperative|residence/i;

async function wikidataLogo(name) {
  const api = 'https://www.wikidata.org/w/api.php?format=json&origin=*&';
  const s = await (await fetch(api + `action=wbsearchentities&type=item&language=fr&uselang=fr&limit=7&search=${encodeURIComponent(name)}`)).json();
  const ids = (s.search || []).map(x => x.id); if (!ids.length) return '';
  const g = await (await fetch(api + `action=wbgetentities&props=claims|descriptions|labels&languages=fr|en&ids=${ids.join('|')}`)).json();
  for (const id of ids) { const e = g.entities?.[id]; if (!e) continue;
    const desc = e.descriptions?.fr?.value || e.descriptions?.en?.value || '', label = e.labels?.fr?.value || e.labels?.en?.value || '';
    if (!(norm(label) === norm(name) || SOCIAL.test(desc))) continue;
    const logo = e.claims?.P154?.[0]?.mainsnak?.datavalue?.value, site = e.claims?.P856?.[0]?.mainsnak?.datavalue?.value;
    if (logo) return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(logo)}?width=240`;
    if (site) return favicon(domainOf(site)); }
  return '';
}
export async function logoFor(b) {
  if (b.logo) return b.logo;
  const site = b.site && domainOf(b.site); if (site) return favicon(site);
  const n = ` ${norm(b.name)} `, k = KNOWN.find(([key]) => n.includes(` ${key} `)); if (k) return favicon(k[1]);
  const ck = norm(b.name); if (ck in cache && Date.now() - cache[ck].t < 30 * 864e5) return cache[ck].src;
  let src = ''; try { src = await wikidataLogo(b.name); } catch {}
  cache[ck] = { src, t: Date.now() }; save(); return src;
}
const initials = name => norm(name).split(' ').filter(w => w.length > 2 || /\d/.test(w)).slice(0, 3).map(w => w[0]).join('').toUpperCase() || '?';

/* ---------- Vue ---------- */
// Outre-mer rapproché de la métropole (encarts au large de la Bretagne et du golfe de Gascogne), pour la carte seulement.
const INSETS = { '971': [-6.2, 45.6], '972': [-6.2, 44.6], '973': [-6.2, 43.2], '974': [-4.4, 43.2], '976': [-4.4, 44.6] };
function moveInset(f) {
  const code = f.properties.code, to = INSETS[code]; if (!to) return f;
  const pts = []; const walk = a => typeof a[0] === 'number' ? pts.push(a) : a.forEach(walk); walk(f.geometry.coordinates);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), k = 1.05 / span;
  const tr = a => typeof a[0] === 'number' ? [to[0] + (a[0] - cx) * k, to[1] + (a[1] - cy) * k] : a.map(tr);
  return { ...f, geometry: { ...f.geometry, coordinates: tr(f.geometry.coordinates) } };
}

const COLORS = { none: '#ffffff', bailleur: '#bfe3b4', contact: '#2e7d32' };
const linkify = (t, esc) => esc(t).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, m => `<a href="mailto:${m}">${m}</a>`)
  .replace(/(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/g, m => `<a href="tel:${m.replace(/[\s.-]/g, '')}">${m}</a>`);

export function initBailleurs({ root, esc, getData }) {
  let map = null, layer = null, geo = null, parsed = null, built = null, current = null;
  const $ = s => root.querySelector(s);
  const pop = $('.bpop'), body = $('.bpop-body');
  const loadGeo = () => geo ||= fetch('data/departements.geojson').then(r => { if (!r.ok) throw new Error('Contours des départements non chargés.'); return r.json(); });

  function openDept(code, nom) {
    const d = parsed.byDept.get(code); current = { code, nom };
    const list = d ? [...d.bailleurs.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr')) : [];
    $('.bpop-title').textContent = `${nom} (${code})`;
    $('.bpop-sub').textContent = list.length ? `${list.length} ${list.length > 1 ? 'bailleurs sociaux' : 'bailleur social'}` : 'Aucun bailleur référencé';
    $('.bpop-back').hidden = true;
    body.innerHTML = list.length ? `<div class="blogos">${list.map((b, i) => `<button type="button" class="blogo" data-i="${i}"><span class="blogo-img" data-ini="${esc(initials(b.name))}"></span><span class="blogo-name">${esc(b.name)}</span><small>${b.contacts.length ? `${b.contacts.length} contact${b.contacts.length > 1 ? 's' : ''}` : 'Pas de contact'}</small></button>`).join('')}</div>`
      : '<p class="muted">Aucun bailleur social n’est cité pour ce département dans l’onglet BAILLEURS.</p>';
    body._list = list; pop.hidden = false; pop.focus();
    list.forEach((b, i) => logoFor(b).then(src => { const el = body.querySelector(`.blogo[data-i="${i}"] .blogo-img`); if (!el || !src || body._list !== list) return;
      const img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.onload = () => { if (img.naturalWidth > 24) { el.classList.add('has'); el.replaceChildren(img); } }; img.src = src; }));
  }
  function openBailleur(b) {
    $('.bpop-title').textContent = b.name; $('.bpop-sub').textContent = `${current.nom} (${current.code})`; $('.bpop-back').hidden = false;
    body.innerHTML = b.contacts.length ? `<ul class="bcontacts">${b.contacts.map(c => `<li>${linkify(c, esc)}</li>`).join('')}</ul>` + (b.shared.length ? `<p class="muted">Contacts notés sur la même ligne que : ${esc(b.shared.join(', '))}.</p>` : '')
      : '<p class="bnone">Pas de contact.</p>';
  }
  body.addEventListener('click', e => { const t = e.target.closest('.blogo'); if (t) openBailleur(body._list[+t.dataset.i]); });
  $('.bpop-back').onclick = () => openDept(current.code, current.nom);
  $('.bpop-close').onclick = () => { pop.hidden = true; };
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); pop.hidden = true; } });

  async function show() {
    const state = $('.bstate'), data = getData();
    if (!map) { map = L.map($('.bmap'), { zoomControl: false, attributionControl: true, minZoom: 4, maxZoom: 10, zoomSnap: .25 }); L.control.zoom({ position: 'bottomright' }).addTo(map);
      map.attributionControl.setPrefix(false).addAttribution('Contours : Etalab (2025)'); }
    map.invalidateSize();
    if (!data) { state.textContent = 'Données non chargées : clé d’accès nécessaire.'; return; }
    if (data.ok === false || !Array.isArray(data.rows)) { state.textContent = data.error || 'Onglet BAILLEURS non transmis : pont Apps Script v1.3 à déployer.'; return; }
    let g; try { g = await loadGeo(); } catch (err) { state.textContent = err.message; return; }
    if (built !== data) {
      parsed = parseBailleurs(data, deptIndex(g.features));
      if (layer) layer.remove();
      layer = L.geoJSON({ type: 'FeatureCollection', features: g.features.map(moveInset) }, {
        style: f => { const lvl = parsed.byDept.get(f.properties.code)?.level || 'none'; return { color: '#7d8b85', weight: .8, fillColor: COLORS[lvl], fillOpacity: 1 }; },
        onEachFeature: (f, l) => { const d = parsed.byDept.get(f.properties.code), n = d ? d.bailleurs.size : 0;
          l.bindTooltip(`<b>${esc(f.properties.nom)} (${esc(f.properties.code)})</b><br>${n ? `${n} bailleur${n > 1 ? 's' : ''}${d.level === 'contact' ? ' · contacts' : ''}` : 'Aucun bailleur'}`, { sticky: true });
          l.on('click', () => openDept(f.properties.code, f.properties.nom));
          l.on('mouseover', () => l.setStyle({ weight: 2, color: '#173e31' })); l.on('mouseout', () => layer.resetStyle(l)); }
      }).addTo(map);
      map.fitBounds(layer.getBounds(), { padding: [16, 16] });
      const nb = [...parsed.byDept.values()], wc = nb.filter(d => d.level === 'contact').length;
      state.textContent = `${nb.length} départements avec bailleurs · ${wc} avec contacts` + (parsed.unknown.length ? ` · ${parsed.unknown.length} ligne(s) au département non reconnu` : '');
      state.title = parsed.unknown.length ? 'Département non reconnu : ' + [...new Set(parsed.unknown)].join(', ') : '';
      built = data;
    }
  }
  return { show, hide: () => { pop.hidden = true; } };
}
