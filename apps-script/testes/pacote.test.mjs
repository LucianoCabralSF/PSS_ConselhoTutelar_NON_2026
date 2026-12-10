// O que sobe para o Google: manifesto, .claspignore e o que NÃO pode existir no código.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

test('appsscript.json: fuso de Manaus, V8, Web App como o dono, acesso anônimo, escopos explícitos', () => {
  const m = JSON.parse(ler('appsscript.json'));
  assert.equal(m.timeZone, 'America/Manaus');
  assert.equal(m.runtimeVersion, 'V8');
  assert.deepEqual(m.webapp, { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' });
  assert.deepEqual([...m.oauthScopes].sort(), [
    'https://www.googleapis.com/auth/drive',
    'https://www.googleapis.com/auth/script.container.ui',
    'https://www.googleapis.com/auth/spreadsheets.currentonly'
  ]);
});

test('.claspignore: só Codigo.js e appsscript.json sobem; testes ficam de fora', () => {
  const linhas = ler('.claspignore').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(linhas, ['**/*', '!Codigo.js', '!appsscript.json']);
});

test('código: nenhum id de pasta escrito, nenhuma operação que apaga dado, nenhuma chamada de rede', () => {
  const src = ler('Codigo.js');
  // Nenhum id do Drive escrito no código: 25+ caracteres de [A-Za-z0-9_-] entre aspas, com
  // minúscula, maiúscula E dígito (nome de coluna, que é só MAIÚSCULA_COM_SUBLINHADO, não casa).
  const idDoDrive = /['"`](?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{25,}['"`]/;
  assert.equal(idDoDrive.test(src), false, 'id do Drive escrito no código');
  assert.equal(idDoDrive.test("var x='1AbCdEfGhIjKlMnOpQrStUvWxYz012345';"), true, 'a trava precisa pegar um id plantado');
  assert.equal(/getFolderById\(\s*['"`]/.test(src), false, 'getFolderById com literal');
  assert.match(src, /getProperty\(PROP_PASTA_MAE\)/);
  for (const proibido of [/\.clear\(/, /\.clearContents\(/, /deleteRows?\(/, /deleteSheet\(/, /deleteColumns?\(/, /UrlFetchApp/, /\.setTrashed\(false\)/]) {
    assert.equal(proibido.test(src), false, String(proibido));
  }
  // setTrashed(true) só em pasta que o próprio pedido criou (a variável `pasta` de inscrever_)
  const usos = src.match(/\.setTrashed\(true\)/g) || [];
  assert.equal(usos.length, 1);
});

test('código: segredo ou link de escrita não estão no fonte', () => {
  const src = ler('Codigo.js');
  assert.equal(/AKfycb[\w-]{20,}/.test(src), false, 'id de deployment do Apps Script');
  assert.equal(/https:\/\/script\.google\.com/.test(src), false);
});
