// Funções puras do Codigo.js: prazo, CPF, fórmula, datas, primeiros bytes.
// Regra da casa: cada trava tem o par "recusa o proibido" + "aceita o legítimo".
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAmbiente, plano, CPF_A, CPF_B, CPF_ZERO, PDF_B64, JPG_B64, PNG_B64 } from './ajuda.mjs';

const { ctx } = criarAmbiente();
const ms = (iso) => new Date(iso).getTime();

const CONFIG_OK = {
  INSCRICOES_INICIO: '11/12/2026 00:00',
  INSCRICOES_FIM: '17/12/2026 23:59',
  ENTREGA_DOCUMENTOS_ATE: '17/12/2026',
  MODO_TESTE: 'NAO'
};

test('CPF: dígito verificador errado é recusado; os certos são aceitos', () => {
  assert.equal(ctx.cpfValido_(CPF_A), true);
  assert.equal(ctx.cpfValido_(CPF_B), true);
  assert.equal(ctx.cpfValido_(CPF_ZERO), true, 'CPF que começa com zero');
  assert.equal(ctx.cpfValido_('529.982.247-25'), true, 'com máscara');
  // mesmo CPF com o último dígito trocado, e com o penúltimo trocado
  assert.equal(ctx.cpfValido_('52998224724'), false);
  assert.equal(ctx.cpfValido_('52998224735'), false);
  assert.equal(ctx.cpfValido_('11111111111'), false, 'sequência repetida passa na conta e não existe');
  assert.equal(ctx.cpfValido_('1234567890'), false, 'só 10 dígitos');
  assert.equal(ctx.cpfValido_(''), false);
  assert.equal(ctx.cpfValido_(undefined), false);
});

test('fórmula: texto que começa com = + - @ ou tab é neutralizado; texto normal passa intacto', () => {
  for (const perigo of ['=1+1', '=HYPERLINK("http://x","y")', '+55 92 99999-0000', '-2+3', '@SUM(A1)', '\t=1', '\r=1', '  =1+1']) {
    assert.equal(ctx.neutralizarFormula_(perigo), "'" + perigo, JSON.stringify(perigo));
  }
  for (const ok of ['Maria da Silva', 'a=b', "O'Neil", 'Rua 7 - Centro', '', '1234', 'e-mail@x.com']) {
    assert.equal(ctx.neutralizarFormula_(ok), ok, JSON.stringify(ok));
  }
  assert.equal(ctx.neutralizarFormula_(42), 42, 'não-string não é mexido');
});

test('data da CONFIG: texto dd/MM/aaaa [HH:mm] e Date, sempre em -04:00', () => {
  assert.equal(ctx.lerDataConfig_('11/12/2026 00:00', false), ms('2026-12-11T00:00:00-04:00'));
  assert.equal(ctx.lerDataConfig_('11/12/2026', false), ms('2026-12-11T00:00:00-04:00'));
  assert.equal(ctx.lerDataConfig_('  1/2/2027 08:05 ', false), ms('2027-02-01T08:05:00-04:00'));
  // fim: só data = até 23:59:59; com hora = até o fim daquele minuto
  assert.equal(ctx.lerDataConfig_('17/12/2026', true), ms('2026-12-17T23:59:59-04:00'));
  assert.equal(ctx.lerDataConfig_('17/12/2026 23:59', true), ms('2026-12-17T23:59:59-04:00'));
  assert.equal(ctx.lerDataConfig_('17/12/2026 18:30', true), ms('2026-12-17T18:30:59-04:00'));
  // Date (o Sheets converteu sozinho)
  assert.equal(ctx.lerDataConfig_(new Date('2026-12-11T00:00:00-04:00'), false), ms('2026-12-11T00:00:00-04:00'));
  assert.equal(ctx.lerDataConfig_(new Date('2026-12-17T00:00:00-04:00'), true), ms('2026-12-17T23:59:59-04:00'), 'Date só de data no fim');
  assert.equal(ctx.lerDataConfig_(new Date('2026-12-17T23:59:00-04:00'), true), ms('2026-12-17T23:59:59-04:00'));
});

test('data da CONFIG: valor ilegível devolve null (nunca chuta)', () => {
  const ruins = ['', '   ', undefined, null, 'amanhã', '31/02/2026', '32/12/2026', '17/13/2026', '2026-12-17',
    '17/12/26', '17/12/2026 25:00', '17/12/2026 10:75', 12345, true, new Date('lixo'), new Date('1899-12-30T08:00:00-04:00'), {}];
  for (const v of ruins) assert.equal(ctx.lerDataConfig_(v, false), null, 'início: ' + String(v));
  for (const v of ruins) assert.equal(ctx.lerDataConfig_(v, true), null, 'fim: ' + String(v));
});

test('prazo: antes / dentro / depois, nas bordas', () => {
  const p = (iso, cfg = CONFIG_OK) => plano(ctx.decidirPeriodo_(cfg, ms(iso)));
  assert.deepEqual([p('2026-12-10T23:59:59-04:00').situacao, p('2026-12-10T23:59:59-04:00').aberto], ['antes', false]);
  assert.deepEqual([p('2026-12-11T00:00:00-04:00').situacao, p('2026-12-11T00:00:00-04:00').aberto], ['aberto', true], 'primeiro segundo');
  assert.deepEqual([p('2026-12-14T12:00:00-04:00').situacao, p('2026-12-14T12:00:00-04:00').aberto], ['aberto', true]);
  assert.deepEqual([p('2026-12-17T23:59:59-04:00').situacao, p('2026-12-17T23:59:59-04:00').aberto], ['aberto', true], 'último segundo');
  assert.deepEqual([p('2026-12-18T00:00:00-04:00').situacao, p('2026-12-18T00:00:00-04:00').aberto], ['encerrado', false]);
  // 17/12 23h de Manaus já é 18/12 03h UTC: o prazo tem que ser lido em Manaus, não em UTC
  assert.equal(p('2026-12-18T03:00:00Z').situacao, 'aberto');
  assert.equal(p('2026-12-18T04:00:00Z').situacao, 'encerrado');
});

test('prazo: CONFIG ilegível ou ausente = FECHADO (falha fechada)', () => {
  const ago = ms('2026-12-14T12:00:00-04:00'); // dentro do prazo, se a CONFIG fosse legível
  const casos = [
    {}, undefined, null,
    { ...CONFIG_OK, INSCRICOES_FIM: 'em breve' },
    { ...CONFIG_OK, INSCRICOES_INICIO: '' },
    { ...CONFIG_OK, INSCRICOES_INICIO: undefined },
    { ...CONFIG_OK, INSCRICOES_INICIO: '17/12/2026', INSCRICOES_FIM: '11/12/2026' } // início depois do fim
  ];
  for (const cfg of casos) {
    const r = plano(ctx.decidirPeriodo_(cfg, ago));
    assert.equal(r.situacao, 'indisponivel', JSON.stringify(cfg));
    assert.equal(r.aberto, false);
    assert.notEqual(r.configErro, '');
    assert.equal(r.inicioMs, null);
  }
  // par: a mesma data com a CONFIG legível abre
  assert.equal(plano(ctx.decidirPeriodo_(CONFIG_OK, ago)).aberto, true);
});

test('modo teste: só "SIM" exato liga, e abre fora do prazo', () => {
  const depois = ms('2026-12-20T12:00:00-04:00');
  assert.equal(plano(ctx.decidirPeriodo_({ ...CONFIG_OK, MODO_TESTE: 'NAO' }, depois)).aberto, false);
  for (const sim of ['SIM', 'sim', ' Sim ']) {
    const r = plano(ctx.decidirPeriodo_({ ...CONFIG_OK, MODO_TESTE: sim }, depois));
    assert.equal(r.aberto, true, sim);
    assert.equal(r.modoTeste, true);
  }
  for (const nao of ['', 'NAO', 'não', 'TESTE', 'SIM, talvez', true, 1, undefined, '1', 'true']) {
    const r = plano(ctx.decidirPeriodo_({ ...CONFIG_OK, MODO_TESTE: nao }, depois));
    assert.equal(r.aberto, false, String(nao));
    assert.equal(r.modoTeste, false);
  }
  // CONFIG de prazo quebrada + modo teste: abre (o dono ligou de propósito) e o erro continua visível
  const r = plano(ctx.decidirPeriodo_({ MODO_TESTE: 'SIM' }, depois));
  assert.equal(r.aberto, true);
  assert.equal(r.situacao, 'indisponivel');
  assert.notEqual(r.configErro, '');
});

test('ENTREGA_DOCUMENTOS_ATE ilegível não fecha as inscrições, mas avisa', () => {
  const r = plano(ctx.decidirPeriodo_({ ...CONFIG_OK, ENTREGA_DOCUMENTOS_ATE: 'depois' }, ms('2026-12-14T12:00:00-04:00')));
  assert.equal(r.aberto, true);
  assert.equal(r.entregaDocumentosAte, '');
  assert.equal(r.avisos.length, 1);
});

test('status: formato exato do contrato (aberto) e (indisponível)', () => {
  const aberto = plano(ctx.montarStatus_(ctx.decidirPeriodo_(CONFIG_OK, ms('2026-12-11T08:30:00-04:00')), ms('2026-12-11T08:30:00-04:00')));
  assert.deepEqual(aberto, {
    ok: true,
    agora: '2026-12-11T08:30:00-04:00',
    periodo: {
      inicio: '2026-12-11T00:00:00-04:00',
      fim: '2026-12-17T23:59:59-04:00',
      entregaDocumentosAte: '2026-12-17',
      situacao: 'aberto',
      aberto: true,
      modoTeste: false
    },
    limites: { maxArquivoBytes: 5242880, maxTotalBytes: 20971520, tiposAceitos: ['application/pdf', 'image/jpeg', 'image/png'] },
    configErro: ''
  });
  const indisp = plano(ctx.montarStatus_(ctx.decidirPeriodo_({}, ms('2026-12-11T08:30:00-04:00')), ms('2026-12-11T08:30:00-04:00')));
  assert.equal(indisp.periodo.situacao, 'indisponivel');
  assert.equal(indisp.periodo.inicio, '');
  assert.equal(indisp.periodo.fim, '');
  assert.equal(indisp.periodo.aberto, false);
  assert.notEqual(indisp.configErro, '');
});

test('nascimento: aceita data real, recusa impossível, futura e outro formato', () => {
  const agora = ms('2026-12-12T10:00:00-04:00');
  assert.deepEqual(plano(ctx.lerNascimento_('1990-05-20', agora)), { ok: true, iso: '1990-05-20' });
  assert.deepEqual(plano(ctx.lerNascimento_('2000-02-29', agora)), { ok: true, iso: '2000-02-29' }, 'bissexto');
  assert.deepEqual(plano(ctx.lerNascimento_('2026-12-12', agora)), { ok: true, iso: '2026-12-12' }, 'hoje');
  for (const ruim of ['1990-02-31', '1999-02-29', '2026-12-13', '20/05/1990', '1990-5-2', '1899-01-01', '', null, 19900520]) {
    assert.equal(ctx.lerNascimento_(ruim, agora).ok, false, String(ruim));
  }
});

test('idade: calculada no fuso de Manaus, conta o aniversário', () => {
  assert.equal(ctx.calcularIdade_('1990-05-20', ms('2026-05-19T12:00:00-04:00')), 35);
  assert.equal(ctx.calcularIdade_('1990-05-20', ms('2026-05-20T00:00:00-04:00')), 36, 'no dia do aniversário');
  // 20/05 01h UTC ainda é 19/05 21h em Manaus: ainda não fez aniversário
  assert.equal(ctx.calcularIdade_('1990-05-20', ms('2026-05-20T01:00:00Z')), 35);
});

test('primeiros bytes: reconhece PDF, JPG e PNG (bytes com sinal) e recusa o resto', () => {
  const dec = (b64) => Array.from(Buffer.from(b64, 'base64')).map((b) => (b > 127 ? b - 256 : b));
  assert.equal(ctx.tipoPorPrimeirosBytes_(dec(PDF_B64)), 'application/pdf');
  assert.equal(ctx.tipoPorPrimeirosBytes_(dec(JPG_B64)), 'image/jpeg');
  assert.equal(ctx.tipoPorPrimeirosBytes_(dec(PNG_B64)), 'image/png');
  assert.equal(ctx.tipoPorPrimeirosBytes_(Array.from(Buffer.from('MZ\x90\x00 executavel'))), null, 'executável');
  assert.equal(ctx.tipoPorPrimeirosBytes_(Array.from(Buffer.from('<html><script>'))), null);
  assert.equal(ctx.tipoPorPrimeirosBytes_(Array.from(Buffer.from('GIF89a......'))), null, 'GIF não é aceito');
  assert.equal(ctx.tipoPorPrimeirosBytes_([0x89, 0x50, 0x4e, 0x47]), null, 'PNG truncado');
  assert.equal(ctx.tipoPorPrimeirosBytes_([]), null);
  assert.equal(ctx.tipoPorPrimeirosBytes_(null), null);
});

test('tamanho do base64 e nome de arquivo', () => {
  assert.equal(ctx.tamanhoBase64_('QUJD'), 3);
  assert.equal(ctx.tamanhoBase64_('QUI='), 2);
  assert.equal(ctx.tamanhoBase64_('QQ=='), 1);
  assert.equal(ctx.normalizarNomeArquivo_('certidões negativas.PDF', 'certidoes_negativas', 'application/pdf'), 'certidoes_negativas_certidoes_negativas.pdf');
  // caminho e extensão enganosa: vale o tipo REAL
  assert.equal(ctx.normalizarNomeArquivo_('../../etc/passwd.exe', 'rg', 'application/pdf'), 'rg_passwd.pdf');
  assert.equal(ctx.normalizarNomeArquivo_('', 'selfie', 'image/png'), 'selfie_arquivo.png');
  assert.equal(ctx.normalizarNomeArquivo_('=cmd|x.jpg', 'selfie', 'image/jpeg'), 'selfie_cmd_x.jpg', 'nome nunca começa com fórmula');
});

test('datas de saída: ISO de Manaus, dd/MM/aaaa HH:mm:ss e protocolo', () => {
  const t = ms('2026-12-11T08:30:00-04:00');
  assert.equal(ctx.isoManaus_(t), '2026-12-11T08:30:00-04:00');
  assert.equal(ctx.dataHoraBR_(t), '11/12/2026 08:30:00');
  assert.equal(ctx.carimboCompacto_(t), '20261211083000');
  assert.match(ctx.gerarProtocolo_(t), /^PSS-CT-2026-20261211083000-\d{4}$/);
});

test('células editadas à mão: CPF numérico recupera o zero; nascimento Date volta a texto ISO', () => {
  assert.equal(ctx.cpfDaCelula_(1234567890), '01234567890');
  assert.equal(ctx.cpfDaCelula_(CPF_ZERO), CPF_ZERO);
  assert.equal(ctx.cpfDaCelula_(Number(CPF_ZERO)), CPF_ZERO, 'número que perdeu o zero');
  assert.equal(ctx.nascimentoDaCelula_(new Date('1990-05-20T00:00:00-04:00')), '1990-05-20');
  assert.equal(ctx.nascimentoDaCelula_('1990-05-20'), '1990-05-20');
});
