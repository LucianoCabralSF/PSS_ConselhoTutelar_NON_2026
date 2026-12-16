// validarInscricao_: o corpo do POST inteiro. Cada recusa tem o par "aceita o legítimo".
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAmbiente, plano, corpoValido, arquivosCompletos, CPF_A, PDF_B64 } from './ajuda.mjs';

const { ctx } = criarAmbiente();
const AGORA = new Date('2026-12-12T10:00:00-04:00').getTime();
const validar = (corpo) => plano(ctx.validarInscricao_(corpo, AGORA));
const recusa = (corpo, campo) => {
  const r = validar(corpo);
  assert.equal(r.ok, false, 'deveria recusar: ' + campo);
  assert.equal(r.codigo, 'VALIDACAO');
  assert.ok(r.mensagem && r.mensagem.length > 5, 'mensagem em português');
  if (campo) assert.equal(r.campo, campo);
  return r;
};

test('corpo legítimo é aceito e normalizado (CPF/telefone só dígitos, idade calculada)', () => {
  const r = validar(corpoValido());
  assert.equal(r.ok, true);
  assert.equal(r.dados.cpf, CPF_A);
  assert.equal(r.dados.telefone, '92999990000');
  assert.equal(r.dados.dataNascimento, '1990-05-20');
  assert.equal(r.dados.idade, 36);
  assert.equal(r.dados.arquivos.length, 6);
  assert.equal(r.dados.confirmarSubstituicao, false);
});

test('idade e modo de teste que vêm no corpo são IGNORADOS', () => {
  const r = validar(corpoValido({ idadeDeclarada: 999, idade: 5, modoTeste: true, modo_teste: '1', teste: true, protocoloAnteriorSubstituido: 'PSS-X' }));
  assert.equal(r.ok, true);
  assert.equal(r.dados.idade, 36);
  assert.equal('modoTeste' in r.dados, false);
  assert.equal('protocoloAnteriorSubstituido' in r.dados, false);
});

test('CPF com dígito errado é recusado; o certo é aceito', () => {
  recusa(corpoValido({ cpf: '52998224724' }), 'cpf');
  recusa(corpoValido({ cpf: '11111111111' }), 'cpf');
  recusa(corpoValido({ cpf: 'abc52998224725' }), 'cpf');
  recusa(corpoValido({ cpf: '' }), 'cpf');
  recusa(corpoValido({ cpf: undefined }), 'cpf');
  assert.equal(validar(corpoValido({ cpf: '529.982.247-25' })).ok, true);
});

test('cada campo obrigatório ausente é recusado; os opcionais podem faltar', () => {
  const obrigatorios = ['nomeCompleto', 'rg', 'dataNascimento', 'estadoCivil', 'email', 'telefone',
    'endereco', 'bairro', 'escolaridade', 'situacaoSuplenciaAnterior', 'participouProcessoAnterior',
    'documentDeliveryOption', 'arquivos'];
  for (const campo of obrigatorios) {
    const c = corpoValido();
    delete c[campo];
    recusa(c, campo);
  }
  for (const campo of ['nomeCompleto', 'rg', 'estadoCivil', 'endereco', 'bairro']) {
    recusa(corpoValido({ [campo]: '   ' }), campo); // só espaços também é vazio
  }
  for (const campo of ['classificacaoAnterior', 'observacoes', 'redeSocial']) {
    const c = corpoValido();
    delete c[campo];
    assert.equal(validar(c).ok, true, campo + ' é opcional');
  }
});

test('as quatro declarações precisam ser exatamente true', () => {
  for (const campo of ['declaraDisponibilidade', 'declaraNovaManifestacao', 'declaraCienciaEdital', 'aceitaLgpd']) {
    recusa(corpoValido({ [campo]: false }), campo);
    recusa(corpoValido({ [campo]: 'true' }), campo);
    recusa(corpoValido({ [campo]: 1 }), campo);
    recusa(corpoValido({ [campo]: undefined }), campo);
  }
  assert.equal(validar(corpoValido({ participouProcessoAnterior: true, classificacaoAnterior: '3º lugar' })).ok, true);
  recusa(corpoValido({ participouProcessoAnterior: 'sim' }), 'participouProcessoAnterior');
});

test('e-mail, rede social e telefone', () => {
  recusa(corpoValido({ email: 'sem-arroba' }), 'email');
  recusa(corpoValido({ email: 'a b@x.com' }), 'email');
  recusa(corpoValido({ redeSocial: 'maria_exemplo' }), 'redeSocial');
  // rede social é OPCIONAL (16/12/2026): vazio passa e grava vazio; preenchida errado continua recusada
  const semRede = validar(corpoValido({ redeSocial: '' }));
  assert.equal(semRede.ok, true);
  assert.equal(semRede.dados.redeSocial, '');
  assert.equal(validar(corpoValido({ redeSocial: '   ' })).ok, true);
  recusa(corpoValido({ redeSocial: 'https://twitter.com/maria' }), 'redeSocial');
  assert.equal(validar(corpoValido({ redeSocial: 'https://facebook.com/maria.exemplo' })).ok, true);
  recusa(corpoValido({ telefone: '999990000' }), 'telefone'); // 9 dígitos
  recusa(corpoValido({ telefone: '929999900001' }), 'telefone'); // 12 dígitos
  assert.equal(validar(corpoValido({ telefone: '9232120000' })).ok, true, '10 dígitos (fixo)');
  assert.equal(validar(corpoValido({ telefone: '92999990000' })).ok, true, '11 dígitos');
});

test('data de nascimento: impossível, futura e outro formato são recusadas', () => {
  for (const ruim of ['1990-02-31', '2027-01-01', '20/05/1990', '', 19900520, '1890-01-01']) {
    recusa(corpoValido({ dataNascimento: ruim }), 'dataNascimento');
  }
  assert.equal(validar(corpoValido({ dataNascimento: '2000-02-29' })).ok, true);
});

test('tamanho máximo de texto: no limite passa, um a mais é recusado', () => {
  const limites = { nomeCompleto: 120, rg: 25, estadoCivil: 30, redeSocial: 200, endereco: 200, bairro: 80,
    escolaridade: 60, classificacaoAnterior: 40, situacaoSuplenciaAnterior: 80, observacoes: 1000 };
  for (const [campo, max] of Object.entries(limites)) {
    const base = campo === 'redeSocial' ? 'https://instagram.com/' : '';
    assert.equal(validar(corpoValido({ [campo]: base + 'a'.repeat(max - base.length) })).ok, true, `${campo} com ${max}`);
    recusa(corpoValido({ [campo]: base + 'a'.repeat(max - base.length + 1) }), campo);
  }
  // e-mail: 120 passa, 121 não
  const mail = (n) => 'a'.repeat(n - '@example.com'.length) + '@example.com';
  assert.equal(validar(corpoValido({ email: mail(120) })).ok, true);
  recusa(corpoValido({ email: mail(121) }), 'email');
});

test('texto não-string é recusado; caractere de controle é limpo', () => {
  recusa(corpoValido({ nomeCompleto: 123 }), 'nomeCompleto');
  recusa(corpoValido({ endereco: { x: 1 } }), 'endereco');
  recusa(corpoValido({ bairro: ['a'] }), 'bairro');
  const r = validar(corpoValido({ nomeCompleto: 'Maria\u0000\nExemplo', observacoes: 'linha 1\nlinha 2' }));
  assert.equal(r.dados.nomeCompleto, 'Maria  Exemplo', 'controle e quebra de linha viram espaço em campo de uma linha');
  assert.equal(r.dados.observacoes, 'linha 1\nlinha 2', 'observações pode ter quebra de linha');
});

test('corpo que não é objeto é recusado', () => {
  for (const ruim of [null, undefined, 'texto', 42, [], true]) recusa(ruim);
});

test('forma de entrega: só upload ou physical', () => {
  recusa(corpoValido({ documentDeliveryOption: 'correio' }), 'documentDeliveryOption');
  recusa(corpoValido({ documentDeliveryOption: undefined }), 'documentDeliveryOption');
  assert.equal(validar(corpoValido({ documentDeliveryOption: 'physical', arquivos: [arquivosCompletos()[0]] })).ok, true);
});

test('arquivos: upload exige os seis', () => {
  for (const falta of ['selfie', 'rg', 'cpf', 'comprovante_residencia', 'certificado_escolaridade', 'certidoes_negativas']) {
    const r = recusa(corpoValido({ arquivos: arquivosCompletos().filter((a) => a.fieldName !== falta) }), falta);
    assert.match(r.mensagem, /obrigatório/);
  }
  recusa(corpoValido({ arquivos: 'nada' }), 'arquivos');
  recusa(corpoValido({ arquivos: [] }));
});

test('arquivos: entrega física exige só a selfie e IGNORA os demais', () => {
  const r = validar(corpoValido({ documentDeliveryOption: 'physical' })); // manda os seis, só a selfie conta
  assert.equal(r.ok, true);
  assert.deepEqual(r.dados.arquivos.map((a) => a.fieldName), ['selfie']);
  // par: sem selfie, recusa
  recusa(corpoValido({ documentDeliveryOption: 'physical', arquivos: arquivosCompletos().slice(1) }), 'selfie');
  // um documento ignorado, mesmo estragado, não derruba a inscrição física
  const arqs = arquivosCompletos();
  arqs[1].base64 = '!!!!';
  assert.equal(validar(corpoValido({ documentDeliveryOption: 'physical', arquivos: arqs })).ok, true);
});

test('arquivos: selfie só JPG/PNG; tipo fora da lista; campo desconhecido; repetido', () => {
  const comSelfiePdf = arquivosCompletos();
  comSelfiePdf[0] = { fieldName: 'selfie', fileName: 'selfie.pdf', mimeType: 'application/pdf', base64: PDF_B64 };
  recusa(corpoValido({ arquivos: comSelfiePdf }), 'selfie');
  const gif = arquivosCompletos();
  gif[1].mimeType = 'image/gif';
  recusa(corpoValido({ arquivos: gif }), 'rg');
  recusa(corpoValido({ arquivos: [...arquivosCompletos(), { fieldName: 'senha', fileName: 'a.pdf', mimeType: 'application/pdf', base64: PDF_B64 }] }), 'arquivos');
  recusa(corpoValido({ arquivos: [...arquivosCompletos(), arquivosCompletos()[1]] }), 'rg');
  const semNome = arquivosCompletos();
  semNome[2].fileName = '';
  recusa(corpoValido({ arquivos: semNome }), 'cpf');
});

test('arquivos: PRIMEIROS BYTES têm que bater com o tipo declarado', () => {
  const executavel = Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(80, 1)]).toString('base64');
  const falso = arquivosCompletos();
  falso[1] = { fieldName: 'rg', fileName: 'rg.pdf', mimeType: 'application/pdf', base64: executavel }; // .exe vestido de PDF
  recusa(corpoValido({ arquivos: falso }), 'rg');
  // JPG de verdade declarado como PDF também é recusado (o tipo declarado precisa ser o real)
  const trocado = arquivosCompletos();
  trocado[1].base64 = arquivosCompletos()[0].base64; // bytes de JPG em campo declarado PDF
  recusa(corpoValido({ arquivos: trocado }), 'rg');
  // texto/HTML disfarçado de PNG
  const html = arquivosCompletos();
  html[2].base64 = Buffer.from('<html><script>alert(1)</script></html>   ').toString('base64');
  recusa(corpoValido({ arquivos: html }), 'cpf');
  // par: os verdadeiros passam
  assert.equal(validar(corpoValido()).ok, true);
});

test('arquivos: base64 corrompido ou vazio é recusado', () => {
  for (const b of ['', 'abc', 'ab!d', '====', 'QUJD\nQUJD']) {
    const a = arquivosCompletos();
    a[3].base64 = b;
    recusa(corpoValido({ arquivos: a }), 'comprovante_residencia');
  }
  const naoString = arquivosCompletos();
  naoString[3].base64 = 12345;
  recusa(corpoValido({ arquivos: naoString }), 'comprovante_residencia');
});

const pdfDe = (bytes) => {
  const b = Buffer.alloc(bytes, 0x20);
  b.write('%PDF-1.4\n');
  return b.toString('base64');
};

test('arquivos: 5 MB passa, 5 MB + 1 byte é recusado (por arquivo)', () => {
  const MB5 = 5 * 1024 * 1024;
  const ok = arquivosCompletos();
  ok[1] = { fieldName: 'rg', fileName: 'rg.pdf', mimeType: 'application/pdf', base64: pdfDe(MB5) };
  assert.equal(validar(corpoValido({ arquivos: ok })).ok, true, 'exatamente 5 MB');
  const grande = arquivosCompletos();
  grande[1] = { fieldName: 'rg', fileName: 'rg.pdf', mimeType: 'application/pdf', base64: pdfDe(MB5 + 1) };
  const r = recusa(corpoValido({ arquivos: grande }), 'rg');
  assert.match(r.mensagem, /5 MB/);
});

test('arquivos: total de 20 MB passa, acima disso é recusado', () => {
  const MB5 = 5 * 1024 * 1024;
  const grande = (campo) => ({ fieldName: campo, fileName: campo + '.pdf', mimeType: 'application/pdf', base64: pdfDe(MB5) });
  const pequenos = arquivosCompletos();
  // 3 de 5 MB + 3 pequenos = ~15 MB: passa
  const quinze = [pequenos[0], grande('rg'), grande('cpf'), grande('comprovante_residencia'), pequenos[4], pequenos[5]];
  quinze[2] = { ...quinze[2], mimeType: 'application/pdf' };
  assert.equal(validar(corpoValido({ arquivos: quinze })).ok, true, '~15 MB');
  // 5 de 5 MB = 25 MB: recusa pelo total
  const vinteECinco = [pequenos[0], grande('rg'), grande('cpf'), grande('comprovante_residencia'), grande('certificado_escolaridade'), grande('certidoes_negativas')];
  const r = recusa(corpoValido({ arquivos: vinteECinco }));
  assert.match(r.mensagem, /20 MB/);
});

// ---------------------------------------------------------------- currículo e certificados (opcionais)
const titulo = (n, extra = {}) => ({ fieldName: 'titulo_' + n, fileName: 'certificado ' + n + '.pdf', mimeType: 'application/pdf', base64: PDF_B64, ...extra });
const cincoTitulos = () => [1, 2, 3, 4, 5].map((n) => titulo(n));

test('arquivos opcionais (currículo e certificados): até 5, aceitos no upload E na entrega física', () => {
  assert.equal(validar(corpoValido()).ok, true, 'sem nenhum opcional continua valendo');
  const r = validar(corpoValido({ arquivos: [...arquivosCompletos(), ...cincoTitulos()] }));
  assert.equal(r.ok, true);
  assert.equal(r.dados.arquivos.length, 11);
  // entrega física: dos obrigatórios só a selfie conta; os opcionais entram
  const f = validar(corpoValido({ documentDeliveryOption: 'physical', arquivos: [arquivosCompletos()[0], titulo(1), titulo(2)] }));
  assert.equal(f.ok, true);
  assert.deepEqual(f.dados.arquivos.map((a) => a.fieldName), ['selfie', 'titulo_1', 'titulo_2']);
});

test('arquivos opcionais: o 6º, o repetido e o estragado são recusados; e não dispensam documento obrigatório', () => {
  recusa(corpoValido({ arquivos: [...arquivosCompletos(), titulo(6)] }), 'arquivos');
  recusa(corpoValido({ arquivos: [...arquivosCompletos(), titulo(1), titulo(1)] }), 'titulo_1');
  recusa(corpoValido({ arquivos: [...arquivosCompletos(), titulo(2, { mimeType: 'image/png' })] }), 'titulo_2'); // bytes de PDF, dito PNG
  recusa(corpoValido({ documentDeliveryOption: 'physical', arquivos: [arquivosCompletos()[0], titulo(3, { base64: '!!!!' })] }), 'titulo_3');
  const semRg = arquivosCompletos().filter((a) => a.fieldName !== 'rg');
  recusa(corpoValido({ arquivos: [...semRg, ...cincoTitulos()] }), 'rg');
});
