// Filtres par colonne (v1.11.0) : colonnes Oui / Non et territoires « Oui » à toutes les colonnes cochées. Données fictives.
import assert from 'node:assert/strict';
import { yesNoColumns, matches } from './filters.js';
const sheet = { headers: ['Délégataire', 'Actif', 'Liens', 'Confort d’été', 'Criticité', 'Commentaire', 'Biosourcé'],
  rows: [['CA Fictive', 'Oui', '', 'Oui', 'Non', 'texte', 'Non'], ['CC Exemple', 'Oui', '', 'non', 'Oui', '', 'OUI'], ['DDT Test', 'Oui', '', '', '', 'Oui ?', 'Oui']] };
const shown = (h, i) => i > 0 && !/criticit/i.test(h);
const cols = yesNoColumns(sheet, shown);
assert.deepEqual(cols.map(c => c.label), ['Actif', 'Confort d’été', 'Biosourcé']);
const ci = l => sheet.headers.indexOf(l);
assert.deepEqual(sheet.rows.filter(r => matches(r, [ci('Confort d’été')])).map(r => r[0]), ['CA Fictive']);
assert.deepEqual(sheet.rows.filter(r => matches(r, [ci('Biosourcé')])).map(r => r[0]), ['CC Exemple', 'DDT Test']);
assert.deepEqual(sheet.rows.filter(r => matches(r, [ci('Confort d’été'), ci('Biosourcé')])).map(r => r[0]), []);
assert.equal(matches(sheet.rows[0], []), false);
console.log('test_filters : OK');
