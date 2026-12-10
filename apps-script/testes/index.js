// Porta de entrada para `node --test apps-script/testes/` (no Node 24 uma pasta passada ao --test
// é tratada como arquivo, e `node <pasta>` carrega o index.js dela). Importa todos os *.test.mjs.
// Também funciona o jeito direto: `node --test apps-script/testes/*.test.mjs`.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const arquivos = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.mjs')).sort();
  for (const f of arquivos) await import(pathToFileURL(path.join(__dirname, f)).href);
})();
