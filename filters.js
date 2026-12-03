// v1.11.0 — Filtres par colonne (carte « Délégataires à la pierre » seulement).
// Chaque colonne Oui / Non du tableur devient une case de la légende ; cocher une ou plusieurs cases montre sur la carte
// les territoires qui ont « Oui » dans TOUTES les colonnes cochées. Rattachement des territoires : mêmes règles que « National »
// (départements : ligne DDT sinon ligne « département » ; intercommunalités : SIREN ou même nom).
import { assign, loadGeo } from './national.js?v=1.11.0';

// Même lecture que la fiche : cellule exactement « Oui » / « Non » (casse et espaces ignorés).
const isOui = v => /^oui$/i.test(String(v ?? '').trim()), isNon = v => /^non$/i.test(String(v ?? '').trim());
// Colonnes Oui / Non : colonnes affichées dont au moins une cellule vaut exactement « Oui » ou « Non ».
export function yesNoColumns(sheet, shown) {
  return sheet.headers.map((h, i) => ({ i, label: String(h || `Colonne ${i + 1}`).trim() }))
    .filter(c => shown(sheet.headers[c.i], c.i) && sheet.rows.some(r => isOui(r[c.i]) || isNon(r[c.i])));
}
export const matches = (row, cols) => cols.length > 0 && cols.every(i => isOui(row[i]));

export function createFilters(map, esc, shown) {
  const group = L.featureGroup(), renderer = L.canvas({ padding: .3 }), legend = L.control({ position: 'bottomleft' });
  const KEY = 'pierre.filtres.v1';
  let on; try { on = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { on = new Set(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...on])); } catch {} };
  let cols = [], terr = [], built = null;
  const checked = () => cols.filter(c => on.has(c.label)).map(c => c.i);
  function apply() {
    const ci = checked(); group.clearLayers(); let nd = 0, ne = 0;
    if (ci.length) for (const t of terr) if (matches(t.m.row, ci)) { (t.lvl === 'dept' ? nd++ : ne++);
      group.addLayer(L.geoJSON(t.f, { renderer, style: () => ({ color: '#1f7a3a', weight: t.lvl === 'epci' ? 1.2 : .8, opacity: .9, fillColor: '#2f9e44', fillOpacity: .45 }) })
        .bindTooltip(`<b>${esc(t.m.name)}</b><br><small>${esc(t.nom)}</small>${ci.map(i => `<br>${esc(cols.find(c => c.i === i).label)} : Oui`).join('')}`, { sticky: true })); }
    group.bringToFront();
    const n = legend.getContainer()?.querySelector('.flt-note');
    if (n) n.textContent = !ci.length ? 'Cocher une mention pour voir les territoires « Oui ».' : `${nd} département${nd > 1 ? 's' : ''} · ${ne} intercommunalité${ne > 1 ? 's' : ''} avec « Oui »${ci.length > 1 ? ' à toutes les mentions cochées' : ''}`;
  }
  legend.onAdd = () => { const d = L.DomUtil.create('div', 'nat-legend flt-legend');
    const cnt = c => terr.filter(t => isOui(t.m.row[c.i])).length;
    d.innerHTML = `<b>Filtres <small>territoires « Oui »</small></b><div class="flt-list">${cols.map(c => `<label class="nat-item"><input type="checkbox" data-col="${esc(c.label)}" ${on.has(c.label) ? 'checked' : ''}><i style="background:#2f9e44"></i>${esc(c.label)} <small class="flt-n">${cnt(c)}</small></label>`).join('') || '<span>Aucune colonne Oui / Non trouvée.</span>'}</div>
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
