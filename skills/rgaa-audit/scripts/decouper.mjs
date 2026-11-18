#!/usr/bin/env node
// Découpe un script de la skill en morceaux à coller dans l'onglet — rgaa-audit
//
// Secours pour la capacité « Évaluer du JavaScript » quand le fichier entier
// ne passe pas en un appel (taille, réponse vide, copie infidèle). Les lignes
// de commentaire sont retirées ; chaque morceau est une chaîne JSON, donc à
// recopier tel quel, sans échappement à faire.
//
// Usage :
//   node scripts/decouper.mjs scripts/inventaire.js [--taille 12000]
//
// Sortie : une instruction par appel, séparées par `// --- appel N/M ---`.
// Les appels 1 à M-1 remplissent `window.__rgaaSrc` ; le dernier évalue le
// tout (avec `await` pour rgaa-page.js, qui renvoie une promesse).

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const argv = process.argv.slice(2);
const file = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--taille');
if (!file) {
  console.error('Usage : node decouper.mjs <script.js> [--taille 12000]');
  process.exit(2);
}
const i = argv.indexOf('--taille');
const SIZE = i >= 0 ? +argv[i + 1] : 12000;

// Seules les lignes entièrement commentées sont retirées : sans risque pour
// les regex et les chaînes qui contiennent `//`.
const src = readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
const parts = [];
for (let p = 0; p < src.length; p += SIZE) parts.push(src.slice(p, p + SIZE));

const isAsync = /^\s*\(async\b/m.test(src);
const total = parts.length + 1;
const out = [];
parts.forEach((part, n) => {
  out.push(`// --- appel ${n + 1}/${total} ---`);
  out.push(`${n === 0 ? 'window.__rgaaSrc = [];\n' : ''}window.__rgaaSrc.push(${JSON.stringify(part)}); window.__rgaaSrc.length`);
});
out.push(`// --- appel ${total}/${total} ---`);
out.push(`${isAsync ? 'await ' : ''}(0, eval)(window.__rgaaSrc.join(''))`);
console.log(`// ${basename(file)} : ${src.length} caractères, ${total} appels\n` + out.join('\n'));
