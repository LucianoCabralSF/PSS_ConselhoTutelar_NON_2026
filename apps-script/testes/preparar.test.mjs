// prepararPlanilha (idempotente, nunca apaga), menu e "Ver situação do prazo".
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAmbiente, ambientePronto, plano } from './ajuda.mjs';

const COLUNAS_ABRIL = ['PROTOCOLO', 'DATA_HORA', 'NOME_COMPLETO', 'CPF', 'RG', 'DATA_NASCIMENTO', 'ESTADO_CIVIL', 'EMAIL',
  'REDE_SOCIAL', 'TELEFONE', 'ENDERECO', 'BAIRRO', 'ESCOLARIDADE', 'PARTICIPOU_PROCESSO_ANTERIOR', 'CLASSIFICACAO_ANTERIOR',
  'SITUACAO_SUPLENCIA_ANTERIOR', 'FORMA_ENTREGA_DOCUMENTOS', 'ENTREGA_FISICA_COMPROMETIDA', 'DECLARA_TER_DISPONIBILIDADE',
  'DECLARA_NOVA_MANIFESTACAO', 'DECLARA_CIENCIA_EDITAL', 'ACEITA_LGPD', 'PASTA_CANDIDATO_NOME', 'PASTA_CANDIDATO_URL',
  'ARQ_SELFIE_URL', 'ARQ_RG_URL', 'ARQ_CPF_URL', 'ARQ_COMPROVANTE_RESIDENCIA_URL', 'ARQ_CERTIFICADO_ESCOLARIDADE_URL',
  'ARQ_CERTIDOES_NEGATIVAS_URL', 'NOME_ARQ_SELFIE', 'NOME_ARQ_RG', 'NOME_ARQ_CPF', 'NOME_ARQ_COMPROVANTE_RESIDENCIA',
  'NOME_ARQ_CERTIFICADO_ESCOLARIDADE', 'NOME_ARQ_CERTIDOES_NEGATIVAS', 'OBSERVACOES', 'TIPO_REGISTRO', 'STATUS',
  'SUBSTITUI_PROTOCOLO_ANTERIOR'];

// Retrato de tudo que importa, para comparar antes/depois.
function retrato(amb) {
  return JSON.stringify({
    abas: [...amb.ss.abas.entries()].map(([n, a]) => [n, a.grade, a.maxLinhas, a.maxColunas, Object.keys(a.formatos).length, a.congeladas]),
    props: [...amb.props.entries()],
    pastas: amb.pastas.map((p) => p.nome),
    fuso: amb.ss.fuso
  });
}

test('primeira vez: cria abas, cabeçalho (IDADE no lugar de IDADE_DECLARADA), CONFIG, pasta-mãe e fuso', () => {
  const amb = criarAmbiente();
  const relato = plano(amb.preparar());
  assert.ok(relato.length >= 4);
  const cab = amb.inscricoes().grade[0];
  const esperado = [...COLUNAS_ABRIL];
  esperado.splice(esperado.indexOf('DATA_NASCIMENTO') + 1, 0, 'IDADE');
  // Currículo e certificados (16/12/2026): colunas novas SEMPRE no fim, para não deslocar as de abril.
  for (const n of [1, 2, 3, 4, 5]) esperado.push('ARQ_TITULO_' + n + '_URL');
  for (const n of [1, 2, 3, 4, 5]) esperado.push('NOME_ARQ_TITULO_' + n);
  assert.deepEqual(plano(cab), esperado, 'mesmos nomes do backend de abril, IDADE no lugar de IDADE_DECLARADA');
  assert.equal(cab.includes('IDADE_DECLARADA'), false);
  const cfg = plano(amb.config().grade);
  assert.deepEqual(cfg[0], ['CHAVE', 'VALOR', 'O QUE É']);
  assert.deepEqual(cfg.slice(1).map((l) => [l[0], l[1]]), [
    ['INSCRICOES_INICIO', '11/12/2026 00:00'], ['INSCRICOES_FIM', '17/12/2026 23:59'],
    ['ENTREGA_DOCUMENTOS_ATE', '17/12/2026'], ['MODO_TESTE', 'NAO']
  ]);
  assert.equal(typeof cfg[1][1], 'string', 'datas da CONFIG ficam como TEXTO (o Sheets não troca dia e mês)');
  assert.equal(amb.ss.fuso, 'America/Manaus');
  const id = amb.props.get('PASTA_MAE_ID');
  assert.ok(id, 'id da pasta-mãe guardado na Script Property');
  assert.equal(amb.pastas.length, 1);
  assert.equal(amb.pastas[0].id, id);
  // cabeçalho congelado e linhas vazias já em formato texto
  assert.equal(amb.inscricoes().congeladas, 1);
  assert.equal(amb.inscricoes().formatos['2,4'], '@', 'coluna CPF, linha vazia: texto');
  assert.equal(amb.alertas.length, 1, 'mostrou o resultado na tela');
});

test('rodar duas vezes seguidas: a segunda não muda NADA', () => {
  const amb = criarAmbiente();
  amb.preparar();
  const antes = retrato(amb);
  const relato2 = plano(amb.preparar());
  assert.equal(retrato(amb), antes);
  assert.deepEqual(relato2, ['Tudo já estava pronto. Nada foi alterado.']);
  assert.equal(amb.pastas.length, 1, 'não criou outra pasta-mãe');
});

test('não sobrescreve o que o dono mudou na CONFIG; só acrescenta a chave que faltar', () => {
  const amb = ambientePronto();
  amb.definirConfig('INSCRICOES_FIM', '25/12/2026');
  amb.definirConfig('MODO_TESTE', 'SIM');
  const cfg = amb.config();
  // o dono apagou a linha ENTREGA_DOCUMENTOS_ATE por engano e anotou uma chave dele
  cfg.grade = cfg.grade.filter((l) => l[0] !== 'ENTREGA_DOCUMENTOS_ATE');
  cfg.grade.push(['OBS_DO_DONO', 'não mexer', '']);
  amb.preparar();
  const m = Object.fromEntries(plano(amb.config().grade).slice(1).map((l) => [l[0], l[1]]));
  assert.equal(m.INSCRICOES_FIM, '25/12/2026');
  assert.equal(m.MODO_TESTE, 'SIM');
  assert.equal(m.OBS_DO_DONO, 'não mexer');
  assert.equal(m.ENTREGA_DOCUMENTOS_ATE, '17/12/2026', 'a chave que faltava voltou');
  assert.equal(amb.config().grade.filter((l) => l[0] === 'INSCRICOES_INICIO').length, 1, 'não duplicou chave que já existia');
});

test('NUNCA apaga: dados de inscrição e abas alheias sobrevivem; cabeçalho existente não é reescrito', () => {
  const amb = ambientePronto();
  const aba = amb.inscricoes();
  const linhaReal = aba.grade[0].map((c, i) => (c === 'NOME_COMPLETO' ? 'Pessoa Inventada' : (c === 'CPF' ? '52998224725' : 'x' + i)));
  aba.grade.push(linhaReal);
  aba.formatos['2,6'] = 'yyyy-mm-dd'; // formato que já estava numa célula com dado
  const extra = amb.ss.insertSheet('NOTAS DA SECRETARIA');
  extra.grade.push(['lembrar de ligar']);
  const antesGrade = JSON.stringify(aba.grade);
  amb.preparar();
  assert.equal(JSON.stringify(aba.grade), antesGrade);
  assert.equal(aba.formatos['2,6'], 'yyyy-mm-dd', 'formato de célula com dado não é tocado');
  assert.equal(aba.formatos['3,6'], '@', 'a linha vazia seguinte continua em texto');
  assert.deepEqual(plano(amb.ss.getSheetByName('NOTAS DA SECRETARIA').grade), [['lembrar de ligar']]);
});

test('cabeçalho só é escrito em aba vazia: aba com outro conteúdo recebe aviso, não é reescrita', () => {
  const amb = criarAmbiente();
  const aba = amb.ss.insertSheet('INSCRICOES');
  aba.grade.push(['QUALQUER', 'COISA']);
  const relato = plano(amb.preparar());
  assert.deepEqual(plano(aba.grade), [['QUALQUER', 'COISA']]);
  assert.ok(relato.some((l) => l.startsWith('ATENÇÃO') && l.includes('PROTOCOLO')));
});

test('pasta-mãe: já existente na Script Property não é recriada; id que não abre vira aviso, não pasta nova', () => {
  const amb = criarAmbiente();
  const existente = amb.ctx.DriveApp.createFolder('Pasta que o dono já tinha');
  amb.props.set('PASTA_MAE_ID', existente.getId());
  amb.preparar();
  assert.equal(amb.pastas.length, 1);
  assert.equal(amb.props.get('PASTA_MAE_ID'), existente.getId());

  const amb2 = criarAmbiente();
  amb2.props.set('PASTA_MAE_ID', 'id-que-nao-existe');
  const relato = plano(amb2.preparar());
  assert.equal(amb2.pastas.length, 0, 'não recriou em silêncio');
  assert.equal(amb2.props.get('PASTA_MAE_ID'), 'id-que-nao-existe');
  assert.ok(relato.some((l) => l.includes('ATENÇÃO') && l.includes('PASTA_MAE_ID')));
});

test('prepararPlanilha funciona sem tela (rodando pelo editor)', () => {
  const amb = criarAmbiente();
  amb.estado.uiDisponivel = false;
  assert.doesNotThrow(() => amb.preparar());
  assert.ok(amb.logGeral.join('\n').includes('Preparar planilha'));
});

test('onOpen monta o menu PSS com os dois itens, e as funções do menu existem e são públicas', () => {
  const amb = criarAmbiente();
  amb.ctx.onOpen();
  assert.equal(amb.estado.menu.nome, 'PSS');
  assert.deepEqual(plano(amb.estado.menu.itens), [['Preparar planilha', 'prepararPlanilha'], ['Ver situação do prazo', 'verSituacaoDoPrazo']]);
  for (const [, nomeFn] of amb.estado.menu.itens) {
    assert.equal(typeof amb.ctx[nomeFn], 'function', nomeFn);
    assert.equal(nomeFn.endsWith('_'), false, 'handler de menu não pode ser privado');
  }
});

test('"Ver situação do prazo" mostra em português o que o status devolveria', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  let t = amb.ctx.verSituacaoDoPrazo();
  assert.match(t, /Situação das inscrições: ABERTO/);
  assert.match(t, /Início: 11\/12\/2026 00:00/);
  assert.match(t, /Fim: 17\/12\/2026 23:59/);
  assert.match(t, /Entrega dos documentos até: 17\/12\/2026/);
  assert.match(t, /Modo teste: NÃO/);
  assert.match(t, /ACEITANDO/);
  assert.equal(amb.alertas.at(-1).titulo, 'Situação do prazo');

  amb.definirAgora('2026-12-18T00:00:00-04:00');
  t = amb.ctx.verSituacaoDoPrazo();
  assert.match(t, /ENCERRADO/);
  assert.match(t, /RECUSANDO/);

  amb.definirConfig('MODO_TESTE', 'SIM');
  t = amb.ctx.verSituacaoDoPrazo();
  assert.match(t, /Modo teste: SIM/);
  assert.match(t, /ACEITANDO/);

  amb.definirConfig('MODO_TESTE', 'NAO');
  amb.definirConfig('INSCRICOES_FIM', 'sei lá');
  t = amb.ctx.verSituacaoDoPrazo();
  assert.match(t, /FECHADO/);
  assert.match(t, /PROBLEMA NA CONFIG: INSCRICOES_FIM/);
  assert.match(t, /RECUSANDO/);
});
