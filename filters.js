// v1.11.0 — Filtres par colonne (carte « Délégataires à la pierre » seulement).
// Chaque colonne Oui / Non du tableur devient une case de la légende, avec sa couleur ; chaque mention cochée colore
// les territoires qui ont « Oui » dans cette colonne (v1.11.1 : une couleur par mention, aplats transparents superposés). Rattachement des territoires : mêmes règles que « National »
// (départements : ligne DDT sinon ligne « département » ; intercommunalités : SIREN ou même nom).
import { assign, loadGeo } from './national.js?v=1.11.1';

// Même lecture que la fiche : cellule exactement « Oui » / « Non » (casse et espaces ignorés).
const isOui = v => /^oui$/i.test(String(v ?? '').trim()), isNon = v => /^non$/i.test(String(v ?? '').trim());
// Colonnes Oui / Non : colonnes affichées dont au moins une cellule vaut exactement « Oui » ou « Non ».
export function yesNoColumns(sheet, shown) {
  return sheet.headers.map((h, i) => ({ i, label: String(h || `Colonne ${i + 1}`).trim() }))
    .filter(c => shown(sheet.headers[c.i], c.i) && sheet.rows.some(r => isOui(r[c.i]) || isNon(r[c.i])));
}
// Palette distincte, attribuée dans l'ordre des colonnes du tableur (stable tant que l'ordre des colonnes ne change pas).
export const PALETTE = ['#2f9e44', '#2563a8', '#ef8a17', '#7b3fb5', '#d6336c', '#0c8599', '#b08900', '#c92a2a', '#364fc7', '#5c940d', '#e8590c', '#862e9c', '#1098ad', '#868e96'];
export const colorOf = k => PALETTE[k % PALETTE.length];
export const matches = (row, cols) => cols.length > 0 && cols.every(i => isOui(row[i]));

export function createFilters(map, esc, shown) {
  const group = L.featureGroup(), renderer = L.canvas({ padding: .3 }), legend = L.control({ position: 'bottomleft' });
  const KEY = 'pierre.filtres.v1';
  let on; try { on = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { on = new Set(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...on])); } catch {} };
  let cols = [], terr = [], built = null;
    function apply() {
    const sel = cols.map((c, k) => ({ ...c, color: colorOf(k) })).filter(c => on.has(c.label)); group.clearLayers(); const seen = new Set();
    // Une couche par mention cochée ; un territoire « Oui » à plusieurs mentions reçoit les aplats superposés.
    for (const c of sel) for (const t of terr) if (isOui(t.m.row[c.i])) { seen.add(t);
      const all = sel.filter(x => isOui(t.m.row[x.i]));
      group.addLayer(L.geoJSON(t.f, { renderer, style: () => ({ color: c.color, weight: t.lvl === 'epci' ? 1.4 : 1, opacity: .95, fillColor: c.color, fillOpacity: all.length > 1 ? .3 : .45 }) })
        .bindTooltip(`<b>${esc(t.m.name)}</b><br><small>${esc(t.nom)}</small>${all.map(x => `<br><i class="flt-sw" style="background:${x.color}"></i>${esc(x.label)} : Oui`).join('')}`, { sticky: true })); }
    group.bringToFront();
    const nd = [...seen].filter(t => t.lvl === 'dept').length, ne = seen.size - nd;
    const n = legend.getContainer()?.querySelector('.flt-note');
    if (n) n.textContent = !sel.length ? 'Cocher une mention pour voir les territoires « Oui ».' : `${nd} département${nd > 1 ? 's' : ''} · ${ne} intercommunalité${ne > 1 ? 's' : ''} avec « Oui » à au moins une mention cochée${sel.length > 1 ? ' (couleurs superposées si plusieurs)' : ''}`;
  }
  legend.onAdd = () => { const d = L.DomUtil.create('div', 'nat-legend flt-legend');
    const cnt = c => terr.filter(t => isOui(t.m.row[c.i])).length;
    d.innerHTML = `<b>Filtres <small>territoires « Oui »</small></b><div class="flt-list">${cols.map((c, k) => `<label class="nat-item"><input type="checkbox" data-col="${esc(c.label)}" ${on.has(c.label) ? 'checked' : ''}><i style="background:${colorOf(k)}"></i>${esc(c.label)} <small class="flt-n">${cnt(c)}</small></label>`).join('') || '<span>Aucune colonne Oui / Non trouvée.</span>'}</div>
      <div class="flt-act"><button type="button" class="flt-clear">Tout décocher</button></div><small class="flt-note nat-note"></small>`;
    L.DomEvent.disableClickPropagation(d); L.DomEvent.disableScrollPropagation(d);
    d.addEventListener('change', e => { const k = e.target?.dataset?.col; if (k == null) return; e.target.checked ? on.add(k) : on.delete(k); save(); apply(); });
    d.querySelector('.flt-clear').onclick = () => { on.clear(); save(); d.querySelectorAll('input[data-col]').forEach(x => { x.checked = false; }); apply(); };
    return d; };
  async function show(sheet) {
    const [dg, eg] = await loadGeo();
    if (built !== sheet) {
      cols = yesNoColumns(sheet, shown);
      const r = assign(sheet, dg.features.map(f => ({ ...f.properties, f })), eg.features.map(f => ({ ...f.properties, f })));
      terr = [...r.depts.map(t => ({ ...t, lvl: 'dept' })), ...r.epcis.map(t => ({ ...t, lvl: 'epci' }))];
      built = sheet; legend.remove();
    }
    group.addTo(map); legend.addTo(map); apply();
  }
  function hide() { group.remove(); legend.remove(); }
  return { show, hide };
}
