// v1.9.0 — bouton « National » : chaque territoire du tableur est coloré d'après deux colonnes.
// 1. « Certification demandée » contient « non » → aplat rouge transparent (prioritaire) ;
// 2. sinon « BEE intégré dans (les) marges » : AUCUN LABEL CERTIFICATEUR CITÉ = bleu, BEE CITÉ ou Oui = vert, LABELS COFRAC = orange,
//    À venir = gris, Non = violet ; autre valeur ou vide = contour seul.
// Les départements portent la ligne DDT / département (mêmes règles que la fiche, match.js), les intercommunalités délégataires
// sont dessinées par-dessus. Contours : Etalab « contours administratifs » 2025, simplifiés à 1 000 m (data/).
import { norm, core } from './match.js?v=1.2.0';

export const NATIONAL_COLORS = [
  ['cert', 'Certification demandée : non', '#d32f2f'],
  ['aucun', 'Aucun label certificateur cité', '#2563a8'],
  ['bee', 'BEE cité ou oui', '#2f9e44'],
  ['cofrac', 'Labels COFRAC', '#ef8a17'],
  ['avenir', 'À venir', '#8c959f'],
  ['non', 'Non', '#7b3fb5'],
];
const COLOR = Object.fromEntries(NATIONAL_COLORS.map(([k, , c]) => [k, c]));

export function beeClass(v) {
  const n = norm(v);
  if (!n) return '';
  if (/aucun label/.test(n)) return 'aucun';
  if (/cofrac/.test(n)) return 'cofrac';
  if (/a venir/.test(n)) return 'avenir';
  if (/bee cite/.test(n) || n === 'oui') return 'bee';
  if (n === 'non') return 'non';
  return '';
}
export const certRefused = v => /(^| )non( |$)/.test(norm(v));
export function columnsOf(headers = []) {
  const find = re => headers.findIndex(h => re.test(norm(h)));
  return { cert: find(/certification demandee/), bee: find(/bee .*integre.*marge/), siren: find(/\bsiren\b|code epci/) };
}
export function classify(row, cols) {
  if (cols.cert >= 0 && certRefused(row[cols.cert])) return 'cert';
  return cols.bee >= 0 ? beeClass(row[cols.bee]) : '';
}

const isDdt = s => /\bddtm?\b|direction departementale des territoires/.test(norm(s));
const isDept = s => /\b(departement|departemental|departementale|cd)\b/.test(norm(s));
const inactive = row => norm(row[1]) === 'non';
const sameDept = (name, d) => { const a = core(name).filter(w => !/^\d+$/.test(w) || w.length > 3), b = core(d.nom);
  return (a.length && a.join(' ') === b.join(' ')) || norm(name).split(' ').includes(String(d.code).toLowerCase()); };
const sameEpci = (row, name, e, sirenCol) => {
  if (sirenCol >= 0 && String(row[sirenCol] ?? '').replace(/\D/g, '') === String(e.code)) return true;
  const a = core(name), b = core(e.nom); return a.length > 0 && a.join(' ') === b.join(' '); };

// Territoire → ligne du tableur. Départements : DDT active sinon ligne « département » ; intercommunalités : SIREN ou même nom.
export function assign(sheet, depts, epcis) {
  const cols = columnsOf(sheet.headers);
  const named = sheet.rows.map(row => ({ row, name: String(row[0] ?? '').trim() })).filter(x => x.name && !inactive(x.row));
  const ddt = named.filter(x => isDdt(x.name)), dep = named.filter(x => !isDdt(x.name) && isDept(x.name)), epc = named.filter(x => !isDdt(x.name) && !isDept(x.name));
  const out = { cols, depts: [], epcis: [] };
  for (const d of depts) { const m = ddt.find(x => sameDept(x.name, d)) || dep.find(x => sameDept(x.name, d)); if (m) out.depts.push({ ...d, m, cls: classify(m.row, cols) }); }
  for (const e of epcis) { const m = epc.find(x => sameEpci(x.row, x.name, e, cols.siren)); if (m) out.epcis.push({ ...e, m, cls: classify(m.row, cols) }); }
  return out;
}

let geo = null;
const loadGeo = () => geo ||= Promise.all(['data/departements.geojson', 'data/epci.geojson'].map(u => fetch(u).then(r => { if (!r.ok) throw new Error('Contours non chargés (' + u + ')'); return r.json(); })));

export function createNational(map, esc) {
  const group = L.featureGroup(), renderer = L.canvas({ padding: .3 });
  const legend = L.control({ position: 'bottomleft' });
  legend.onAdd = () => { const d = L.DomUtil.create('div', 'nat-legend'); d.innerHTML = `<b>National</b>${NATIONAL_COLORS.map(([, l, c]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join('')}<span><i class="empty"></i>Autre valeur ou vide</span><small class="nat-note"></small>`; return d; };
  let built = null;
  async function show(sheet) {
    const [dg, eg] = await loadGeo();
    if (built !== sheet) {
      group.clearLayers();
      const r = assign(sheet, dg.features.map(f => ({ ...f.properties, f })), eg.features.map(f => ({ ...f.properties, f })));
      const style = (cls, lvl) => ({ color: cls ? COLOR[cls] : '#4b5a54', weight: lvl === 'epci' ? 1.2 : .8, opacity: .9, fillColor: cls ? COLOR[cls] : '#ffffff', fillOpacity: cls ? (cls === 'cert' ? .38 : .42) : .05 });
      const tip = t => { const row = t.m.row, c = r.cols; const lab = NATIONAL_COLORS.find(x => x[0] === t.cls)?.[1];
        return `<b>${esc(t.m.name)}</b><br><small>${esc(t.nom)}</small>` + (c.cert >= 0 ? `<br>Certification demandée : ${esc(row[c.cert] || '—')}` : '') + (c.bee >= 0 ? `<br>BEE intégré dans les marges : ${esc(row[c.bee] || '—')}` : '') + (lab ? '' : '<br><i>Sans couleur (valeur non reconnue)</i>'); };
      for (const t of r.depts) L.geoJSON(t.f, { renderer, style: () => style(t.cls, 'dept') }).bindTooltip(tip(t), { sticky: true }).addTo(group);
      for (const t of r.epcis) L.geoJSON(t.f, { renderer, style: () => style(t.cls, 'epci') }).bindTooltip(tip(t), { sticky: true }).addTo(group);
      const miss = [r.cols.cert < 0 && '« Certification demandée »', r.cols.bee < 0 && '« BEE intégré dans les marges »'].filter(Boolean);
      legend.note = `${r.depts.length} départements · ${r.epcis.length} intercommunalités` + (miss.length ? ` · colonne ${miss.join(' et ')} introuvable` : '');
      built = sheet;
    }
    group.addTo(map); group.bringToFront(); legend.addTo(map);
    const n = legend.getContainer()?.querySelector('.nat-note'); if (n) n.textContent = legend.note;
  }
  function hide() { group.remove(); legend.remove(); }
  return { show, hide };
}
