// Fluxo inteiro: doGet / doPost com planilha, Drive, cache e trava FALSOS em memória.
// Limite honesto: o fake não é o Google. Ele prova a LÓGICA do backend; o comportamento real do Sheets
// (formato texto no appendRow, leitura atrasada) está descrito no relatório como NÃO MEDIDO.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ambientePronto, plano, corpoValido, arquivosCompletos, CPF_A, CPF_B, CPF_ZERO, PDF_B64 } from './ajuda.mjs';

const CONFIG_INICIO = '2026-12-11T00:00:00-04:00';

function chavesDe(o) { return Object.keys(o).sort(); }

// ---------------------------------------------------------------- GET / status

test('GET: status no formato do contrato, lido da CONFIG', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  const s = amb.get();
  assert.deepEqual(chavesDe(s), ['agora', 'configErro', 'limites', 'ok', 'periodo']);
  assert.equal(s.ok, true);
  assert.equal(s.agora, '2026-12-12T10:00:00-04:00');
  assert.deepEqual(s.periodo, {
    inicio: CONFIG_INICIO, fim: '2026-12-17T23:59:59-04:00', entregaDocumentosAte: '2026-12-17',
    situacao: 'aberto', aberto: true, modoTeste: false
  });
  assert.deepEqual(s.limites, { maxArquivoBytes: 5242880, maxTotalBytes: 20971520, tiposAceitos: ['application/pdf', 'image/jpeg', 'image/png'] });
  assert.equal(s.configErro, '');
  assert.equal(amb.get({ action: 'status' }).periodo.aberto, true);
});

test('GET: antes e depois do prazo; mudar a CONFIG muda o site na hora', () => {
  const amb = ambientePronto({ agora: '2026-12-10T10:00:00-04:00' });
  assert.equal(amb.get().periodo.situacao, 'antes');
  amb.definirAgora('2026-12-18T00:00:00-04:00');
  assert.equal(amb.get().periodo.situacao, 'encerrado');
  amb.definirConfig('INSCRICOES_FIM', '20/12/2026'); // a Secretaria prorrogou na planilha, sem republicar
  assert.equal(amb.get().periodo.situacao, 'aberto');
  assert.equal(amb.get().periodo.fim, '2026-12-20T23:59:59-04:00');
  // o Sheets converteu a célula em Date sozinho
  amb.definirConfig('INSCRICOES_FIM', new Date('2026-12-19T00:00:00-04:00'));
  assert.equal(amb.get().periodo.fim, '2026-12-19T23:59:59-04:00');
});

test('GET: parâmetros de URL NÃO ligam modo de teste nem abrem o prazo', () => {
  const amb = ambientePronto({ agora: '2026-12-18T10:00:00-04:00' });
  for (const params of [{ modo_teste: '1' }, { teste: '1' }, { modoTeste: 'true' }, { action: 'status', modo_teste: '1', teste: '1' }]) {
    const s = amb.get(params);
    assert.equal(s.periodo.aberto, false, JSON.stringify(params));
    assert.equal(s.periodo.modoTeste, false);
  }
  const r = amb.get({ action: 'checkCpf', cpf: CPF_A });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'ACAO_INVALIDA');
});

test('GET: CONFIG ilegível = indisponível e FECHADO, com configErro', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  amb.definirConfig('INSCRICOES_FIM', 'logo logo');
  const s = amb.get();
  assert.equal(s.periodo.situacao, 'indisponivel');
  assert.equal(s.periodo.aberto, false);
  assert.equal(s.periodo.inicio, '');
  assert.equal(s.periodo.fim, '');
  assert.match(s.configErro, /INSCRICOES_FIM/);
});

test('GET: aba CONFIG sumida = fechado, sem estourar', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  amb.ss.abas.delete('CONFIG');
  const s = amb.get();
  assert.equal(s.ok, true);
  assert.equal(s.periodo.aberto, false);
});

// ---------------------------------------------------------------- verificarCpf

test('verificarCpf: só devolve {ok, existe}, nada de terceiros', () => {
  const amb = ambientePronto();
  let r = amb.post({ acao: 'verificarCpf', cpf: CPF_A });
  assert.deepEqual(r, { ok: true, existe: false });
  const insc = amb.post(corpoValido());
  assert.equal(insc.ok, true);
  r = amb.post({ acao: 'verificarCpf', cpf: '529.982.247-25' });
  assert.deepEqual(r, { ok: true, existe: true });
  assert.deepEqual(chavesDe(r), ['existe', 'ok']);
  const bruto = JSON.stringify(r);
  for (const proibido of ['Maria', 'example.com', '9999', insc.protocolo, 'drive', 'http']) {
    assert.equal(bruto.includes(proibido), false, proibido);
  }
  assert.deepEqual(amb.post({ acao: 'verificarCpf', cpf: CPF_B }), { ok: true, existe: false }, 'outro CPF não existe');
});

test('verificarCpf: CPF inválido e fora do prazo são recusados', () => {
  const amb = ambientePronto();
  const ruim = amb.post({ acao: 'verificarCpf', cpf: '52998224724' });
  assert.equal(ruim.ok, false);
  assert.equal(ruim.codigo, 'VALIDACAO');
  assert.equal(amb.post({ acao: 'verificarCpf' }).codigo, 'VALIDACAO');
  amb.definirAgora('2026-12-18T00:00:01-04:00');
  const fora = amb.post({ acao: 'verificarCpf', cpf: CPF_A });
  assert.equal(fora.ok, false);
  assert.equal(fora.codigo, 'FORA_DO_PERIODO');
  assert.equal('existe' in fora, false, 'fora do prazo nem diz se existe');
});

// ---------------------------------------------------------------- inscrever: caminho feliz

test('inscrever: caminho feliz grava a linha, salva os arquivos e devolve só o necessário', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  const r = amb.post(corpoValido());
  assert.equal(r.ok, true);
  assert.deepEqual(chavesDe(r), ['dataHora', 'ok', 'protocolo', 'substituiuAnterior', 'teste']);
  assert.match(r.protocolo, /^PSS-CT-2026-20261212100000-\d{4}$/);
  assert.equal(r.dataHora, '12/12/2026 10:00:00');
  assert.equal(r.substituiuAnterior, false);
  assert.equal(r.teste, false);
  assert.equal(JSON.stringify(r).includes('drive.example'), false, 'sem link de pasta/arquivo');

  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.equal(linhas.length, 1);
  const l = linhas[0];
  assert.equal(l.PROTOCOLO, r.protocolo);
  assert.equal(l.CPF, CPF_A);
  assert.equal(l.RG, '1234567-8 SSP/AM');
  assert.equal(l.DATA_NASCIMENTO, '1990-05-20');
  assert.equal(typeof l.DATA_NASCIMENTO, 'string', 'data fica como texto, não vira número serial');
  assert.equal(l.IDADE, '36', 'idade calculada pelo backend');
  assert.equal(l.TELEFONE, '92999990000');
  assert.equal(l.STATUS, 'ATIVA');
  assert.equal(l.TIPO_REGISTRO, 'NOVA');
  assert.equal(l.FORMA_ENTREGA_DOCUMENTOS, 'UPLOAD');
  assert.equal(l.ENTREGA_FISICA_COMPROMETIDA, 'NAO');
  assert.equal(l.ACEITA_LGPD, 'SIM');
  assert.equal(l.PARTICIPOU_PROCESSO_ANTERIOR, 'NAO');
  assert.equal(l.SUBSTITUI_PROTOCOLO_ANTERIOR, '');
  assert.equal(l.DATA_HORA, '12/12/2026 10:00:00');
  assert.match(l.PASTA_CANDIDATO_NOME, /^Maria Exemplo da Silva - PSS-CT-2026-/);
  assert.match(l.ARQ_SELFIE_URL, /^https:\/\/drive\.example\//);
  assert.equal(l.NOME_ARQ_CERTIDOES_NEGATIVAS, 'certidoes_negativas_certidoes.pdf');

  const pasta = amb.pastas.find((p) => p.nome.startsWith('Maria Exemplo'));
  assert.equal(pasta.arquivos.length, 6);
  assert.equal(pasta.lixeira, false);
  assert.equal(pasta.pai.id, amb.props.get('PASTA_MAE_ID'), 'criada dentro da pasta-mãe da Script Property');
  assert.equal(amb.estado.travaPedida, 1);
  assert.equal(amb.estado.travaLiberada, 1, 'trava solta no finally');
});

test('inscrever: CPF com zero à esquerda fica como texto (e o controle mostra o que acontece sem o formato)', () => {
  const amb = ambientePronto();
  assert.equal(amb.post(corpoValido({ cpf: CPF_ZERO })).ok, true);
  const cpfGravado = amb.inscricoes().linhasComoObjetos()[0].CPF;
  assert.equal(cpfGravado, CPF_ZERO);
  assert.equal(typeof cpfGravado, 'string');
  assert.equal(cpfGravado[0], '0');

  // CONTROLE NEGATIVO: planilha SEM o formato texto (alguém limpou a formatação): o Sheets vira número.
  const sem = ambientePronto();
  sem.inscricoes().formatos = {};
  assert.equal(sem.post(corpoValido({ cpf: CPF_ZERO })).ok, true);
  const virouNumero = sem.inscricoes().linhasComoObjetos()[0].CPF;
  assert.equal(typeof virouNumero, 'number', 'o instrumento detecta a perda do zero');
  // ...e o backend ainda reconhece esse CPF (defesa na leitura)
  assert.deepEqual(sem.post({ acao: 'verificarCpf', cpf: CPF_ZERO }), { ok: true, existe: true });
});

test('inscrever: texto que parece fórmula é neutralizado em TODOS os campos de texto', () => {
  const amb = ambientePronto();
  const r = amb.post(corpoValido({
    nomeCompleto: '=HYPERLINK("http://x.example","clique")',
    rg: '+55123',
    estadoCivil: '-cmd',
    endereco: '@SUM(1+1)',
    bairro: '=1+1',
    escolaridade: '=IMPORTXML("http://x.example")',
    observacoes: '=cmd|\' /C calc\'!A0',
    classificacaoAnterior: '+1',
    situacaoSuplenciaAnterior: '@x',
    participouProcessoAnterior: true
  }));
  assert.equal(r.ok, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  for (const c of ['NOME_COMPLETO', 'RG', 'ESTADO_CIVIL', 'ENDERECO', 'BAIRRO', 'ESCOLARIDADE', 'OBSERVACOES', 'CLASSIFICACAO_ANTERIOR', 'SITUACAO_SUPLENCIA_ANTERIOR']) {
    assert.equal(typeof l[c], 'string', c + ' não virou fórmula');
    assert.equal(l[c][0], "'", c + ' começa com apóstrofo');
  }
  // o nome da pasta no Drive não carrega o "=" nem aspas (sanitizado)
  assert.equal(amb.pastas.some((p) => p.nome.includes('"')), false);
});

test('instrumento: a planilha falsa de fato executa fórmula em célula comum (senão o teste acima não provaria nada)', () => {
  const amb = ambientePronto();
  const aba = amb.inscricoes();
  aba.formatos = {};
  aba._gravar(900, 1, '=1+1');
  assert.deepEqual(aba.grade[899][0], { formula: '=1+1' });
});

test('inscrever: entrega física grava só a selfie e marca SIM', () => {
  const amb = ambientePronto();
  const r = amb.post(corpoValido({ documentDeliveryOption: 'physical', arquivos: [arquivosCompletos()[0]] }));
  assert.equal(r.ok, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  assert.equal(l.FORMA_ENTREGA_DOCUMENTOS, 'ENTREGA_FISICA');
  assert.equal(l.ENTREGA_FISICA_COMPROMETIDA, 'SIM');
  assert.match(l.ARQ_SELFIE_URL, /^https:/);
  assert.equal(l.ARQ_RG_URL, '');
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).arquivos.length, 1);
});

// ---------------------------------------------------------------- prazo

test('inscrever: antes e depois do prazo é recusado e NADA é gravado; dentro e nas bordas é aceito', () => {
  const amb = ambientePronto();
  const pastasAntes = amb.pastas.length;
  amb.definirAgora('2026-12-10T23:59:59-04:00');
  assert.equal(amb.post(corpoValido()).codigo, 'FORA_DO_PERIODO');
  amb.definirAgora('2026-12-18T00:00:00-04:00');
  assert.equal(amb.post(corpoValido()).codigo, 'FORA_DO_PERIODO');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
  assert.equal(amb.pastas.length, pastasAntes, 'nenhuma pasta criada');
  amb.definirAgora('2026-12-11T00:00:00-04:00');
  assert.equal(amb.post(corpoValido({ cpf: CPF_A })).ok, true, 'primeiro segundo');
  amb.definirAgora('2026-12-17T23:59:59-04:00');
  assert.equal(amb.post(corpoValido({ cpf: CPF_B })).ok, true, 'último segundo');
});

test('inscrever: CONFIG ilegível recusa (falha fechada)', () => {
  const amb = ambientePronto();
  amb.definirConfig('INSCRICOES_INICIO', 'quando der');
  const r = amb.post(corpoValido());
  assert.equal(r.codigo, 'FORA_DO_PERIODO');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
});

test('modo teste: só pela CONFIG. Abre fora do prazo e marca TESTE; pelo corpo é IGNORADO', () => {
  const amb = ambientePronto({ agora: '2026-12-20T10:00:00-04:00' });
  // proibido: corpo tentando ligar o teste
  for (const extra of [{ modoTeste: true }, { modo_teste: '1' }, { teste: true }, { modoTeste: 'SIM' }]) {
    const r = amb.post(corpoValido(extra));
    assert.equal(r.codigo, 'FORA_DO_PERIODO', JSON.stringify(extra));
  }
  assert.equal(amb.post({ acao: 'verificarCpf', cpf: CPF_A, modoTeste: true }).codigo, 'FORA_DO_PERIODO');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
  // legítimo: o dono liga na planilha
  amb.definirConfig('MODO_TESTE', 'SIM');
  const r = amb.post(corpoValido());
  assert.equal(r.ok, true);
  assert.equal(r.teste, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  assert.equal(l.TIPO_REGISTRO, 'TESTE');
  assert.match(l.PASTA_CANDIDATO_NOME, /^TESTE - /);
  assert.equal(amb.get().periodo.modoTeste, true);
});

test('modo teste pelo corpo, DENTRO do prazo, também é ignorado: a linha nasce NOVA, não TESTE', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  const r = amb.post(corpoValido({ modoTeste: true, modo_teste: '1', teste: true }));
  assert.equal(r.ok, true);
  assert.equal(r.teste, false);
  assert.equal(amb.inscricoes().linhasComoObjetos()[0].TIPO_REGISTRO, 'NOVA');
});

test('modo teste: linhas TESTE e linhas reais não se enxergam (teste não trava candidato de verdade)', () => {
  const amb = ambientePronto({ agora: '2026-12-12T10:00:00-04:00' });
  amb.definirConfig('MODO_TESTE', 'SIM');
  assert.equal(amb.post(corpoValido()).ok, true); // inscrição de teste
  assert.deepEqual(amb.post({ acao: 'verificarCpf', cpf: CPF_A }), { ok: true, existe: true }, 'em modo teste enxerga o teste');
  amb.definirConfig('MODO_TESTE', 'NAO'); // dono desliga
  assert.deepEqual(amb.post({ acao: 'verificarCpf', cpf: CPF_A }), { ok: true, existe: false }, 'a linha de teste não conta como inscrição real');
  const real = amb.post(corpoValido());
  assert.equal(real.ok, true);
  assert.equal(real.substituiuAnterior, false);
  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.deepEqual(linhas.map((x) => [x.TIPO_REGISTRO, x.STATUS]), [['TESTE', 'ATIVA'], ['NOVA', 'ATIVA']]);
});

test('ordem do contrato: validar vem antes do período', () => {
  const amb = ambientePronto({ agora: '2026-12-20T10:00:00-04:00' });
  assert.equal(amb.post(corpoValido({ cpf: '52998224724' })).codigo, 'VALIDACAO');
  assert.equal(amb.post(corpoValido()).codigo, 'FORA_DO_PERIODO');
});

// ---------------------------------------------------------------- duplicidade e substituição

test('JA_EXISTE: segunda inscrição do mesmo CPF sem confirmar é recusada, sem pasta nem linha nova', () => {
  const amb = ambientePronto();
  assert.equal(amb.post(corpoValido()).ok, true);
  const pastas = amb.pastas.length;
  const r = amb.post(corpoValido({ nomeCompleto: 'Outra Pessoa Inventada' }));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'JA_EXISTE');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 1);
  assert.equal(amb.pastas.length, pastas);
  // confirmarSubstituicao só vale se for exatamente true
  assert.equal(amb.post(corpoValido({ confirmarSubstituicao: 'true' })).codigo, 'JA_EXISTE');
  assert.equal(amb.post(corpoValido({ confirmarSubstituicao: 1 })).codigo, 'JA_EXISTE');
});

test('substituição: nascimento DIFERENTE é recusado; IGUAL substitui, marcando a antiga e preenchendo o protocolo anterior pelo backend', () => {
  const amb = ambientePronto();
  const primeira = amb.post(corpoValido());
  assert.equal(primeira.ok, true);

  const errada = amb.post(corpoValido({ confirmarSubstituicao: true, dataNascimento: '1990-05-21' }));
  assert.equal(errada.ok, false);
  assert.equal(errada.codigo, 'NASCIMENTO_NAO_CONFERE');
  let linhas = amb.inscricoes().linhasComoObjetos();
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].STATUS, 'ATIVA', 'a antiga continua ativa');

  // a página tenta forjar o protocolo anterior: é ignorado
  const certa = amb.post(corpoValido({ confirmarSubstituicao: true, nomeCompleto: 'Maria Exemplo Atualizada', protocoloAnteriorSubstituido: 'PSS-CT-2026-FALSO' }));
  assert.equal(certa.ok, true);
  assert.equal(certa.substituiuAnterior, true);
  linhas = amb.inscricoes().linhasComoObjetos();
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].STATUS, 'SUBSTITUIDA');
  assert.equal(linhas[1].STATUS, 'ATIVA');
  assert.equal(linhas[1].SUBSTITUI_PROTOCOLO_ANTERIOR, primeira.protocolo);
  assert.equal(linhas[1].TIPO_REGISTRO, 'SUBSTITUIU_ANTERIOR');
  assert.equal(linhas.filter((l) => l.STATUS === 'ATIVA').length, 1, 'uma só ativa por CPF');
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria Exemplo da Silva')).lixeira, false, 'documentos antigos ficam (decisão da Secretaria)');
});

test('substituição pedida sem inscrição anterior: cria normal', () => {
  const amb = ambientePronto();
  const r = amb.post(corpoValido({ confirmarSubstituicao: true }));
  assert.equal(r.ok, true);
  assert.equal(r.substituiuAnterior, false);
  assert.equal(amb.inscricoes().linhasComoObjetos()[0].TIPO_REGISTRO, 'NOVA');
});

// ---------------------------------------------------------------- corrida (planilha que lê com atraso)

function aoVivoComAtraso(opcoes) {
  const amb = ambientePronto(opcoes);
  amb.inscricoes().refrescar(); // foto da planilha preparada
  amb.inscricoes().atraso = true; // daqui em diante, leitura não enxerga o que acabou de ser gravado (medido no Sheets)
  return amb;
}

test('corrida: com leitura atrasada, a 2ª inscrição do mesmo CPF NÃO duplica (guarda no cache)', () => {
  const amb = aoVivoComAtraso();
  assert.equal(amb.post(corpoValido()).ok, true);
  const segunda = amb.post(corpoValido());
  assert.equal(segunda.codigo, 'JA_EXISTE');
  const verificar = amb.post({ acao: 'verificarCpf', cpf: CPF_A });
  assert.deepEqual(verificar, { ok: true, existe: true }, 'verificarCpf também enxerga pela marca');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 1);
  assert.equal(amb.pastas.filter((p) => p.nome.startsWith('Maria')).length, 1);
});

test('CONTROLE da corrida: sem a guarda do cache o mesmo cenário DUPLICA (prova que o teste acima pega o defeito)', () => {
  const amb = aoVivoComAtraso({ semCache: true });
  assert.equal(amb.post(corpoValido()).ok, true);
  assert.equal(amb.post(corpoValido()).ok, true, 'sem cache a 2ª passa');
  assert.equal(amb.inscricoes().linhasComoObjetos().filter((l) => l.STATUS === 'ATIVA').length, 2);
});

test('corrida + substituição: a linha antiga ainda invisível => espera e relê; se continuar invisível => OCUPADO sem lixo', () => {
  const amb = aoVivoComAtraso();
  const primeira = amb.post(corpoValido());
  assert.equal(primeira.ok, true);
  const pastasAntes = amb.pastas.length;
  // sem refresco: continua invisível -> OCUPADO, nada criado
  const r1 = amb.post(corpoValido({ confirmarSubstituicao: true }));
  assert.equal(r1.codigo, 'OCUPADO');
  assert.equal(amb.pastas.length, pastasAntes, 'não criou pasta órfã');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 1);
  assert.equal(amb.estado.dormiu >= 1, true);
  // com a planilha "alcançando" durante a espera: substitui
  amb.estado.aoDormir = () => amb.inscricoes().refrescar();
  const r2 = amb.post(corpoValido({ confirmarSubstituicao: true }));
  assert.equal(r2.ok, true);
  assert.equal(r2.substituiuAnterior, true);
  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.deepEqual(linhas.map((l) => l.STATUS), ['SUBSTITUIDA', 'ATIVA']);
  assert.equal(linhas[1].SUBSTITUI_PROTOCOLO_ANTERIOR, primeira.protocolo);
});

// ---------------------------------------------------------------- trava e falhas

test('trava: não conseguiu em 20 s => OCUPADO, sem pasta nem linha', () => {
  const amb = ambientePronto({ travaOcupada: true });
  const pastas = amb.pastas.length;
  const r = amb.post(corpoValido());
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'OCUPADO');
  assert.match(r.mensagem, /minuto/);
  assert.equal(amb.pastas.length, pastas);
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
});

test('falha no meio do salvamento: pasta vai para a lixeira, nenhuma linha, ERRO genérico, trava solta', () => {
  const amb = ambientePronto();
  amb.estado.falharArquivoApos = 3; // os 3 primeiros arquivos entram, o 4º falha
  const r = amb.post(corpoValido());
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'ERRO');
  assert.equal(JSON.stringify(r).includes('simulada'), false, 'o detalhe técnico não vai para o candidato');
  const pasta = amb.pastas.find((p) => p.nome.startsWith('Maria'));
  assert.equal(pasta.arquivos.length, 3);
  assert.equal(pasta.lixeira, true, 'documento órfão vai para a lixeira');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
  assert.equal(amb.estado.travaLiberada, 1);
  // par: depois da falha, a mesma pessoa consegue se inscrever (nada ficou marcado)
  amb.estado.falharArquivoApos = undefined;
  assert.equal(amb.post(corpoValido()).ok, true);
});

test('falha ao gravar a linha: pasta na lixeira e, numa substituição, a inscrição antiga volta a ATIVA', () => {
  const amb = ambientePronto();
  assert.equal(amb.post(corpoValido()).ok, true);
  amb.inscricoes().falhaAppend = true;
  const r = amb.post(corpoValido({ confirmarSubstituicao: true }));
  assert.equal(r.codigo, 'ERRO');
  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].STATUS, 'ATIVA', 'a antiga não ficou SUBSTITUIDA à toa');
  const segunda = amb.pastas.filter((p) => p.nome.startsWith('Maria'))[1];
  assert.equal(segunda.lixeira, true);
  // par: sem a falha, funciona
  amb.inscricoes().falhaAppend = false;
  assert.equal(amb.post(corpoValido({ confirmarSubstituicao: true })).ok, true);
});

test('aba INSCRICOES sem a coluna que o código usa: ERRO com a etapa no log, nada gravado', () => {
  const amb = ambientePronto();
  amb.inscricoes().grade[0][amb.inscricoes().grade[0].indexOf('STATUS')] = 'SITUACAO';
  const r = amb.post(corpoValido());
  assert.equal(r.codigo, 'ERRO');
  assert.equal(amb.pastas.filter((p) => p.nome.startsWith('Maria')).length, 0, 'falhou antes de criar pasta');
  assert.match(amb.logErros.join('\n'), /etapa=abrir_planilha/);
});

test('log de erro NÃO carrega CPF, nome nem e-mail (e o controle mostra que a mensagem original os tinha)', () => {
  const amb = ambientePronto();
  const original = `falha ao salvar ${CPF_A} de Maria Exemplo da Silva <maria.exemplo@example.com>`;
  amb.estado.mensagemFalha = original;
  amb.estado.falharArquivoApos = 0;
  assert.equal(amb.post(corpoValido()).codigo, 'ERRO');
  const log = amb.logErros.join('\n');
  assert.ok(log.length > 0, 'logou');
  assert.equal(log.includes(CPF_A), false);
  assert.equal(log.includes('maria.exemplo@example.com'), false);
  assert.equal(log.includes('52998224725'), false);
  assert.match(log, /etapa=drive_arquivos/);
  assert.ok(original.includes(CPF_A) && original.includes('maria.exemplo@example.com'), 'controle: a mensagem original tinha os dados');
});

// ---------------------------------------------------------------- entrada hostil

test('corpo malformado: VALIDACAO sem logar o conteúdo', () => {
  const amb = ambientePronto();
  for (const ruim of ['', '{"cpf":"52998224725","nome":"Maria', 'não é json', '[]', 'null', '42', '"texto"']) {
    const r = amb.post(ruim);
    assert.equal(r.ok, false, ruim);
    assert.equal(r.codigo, 'VALIDACAO', ruim);
  }
  assert.equal(amb.post({ acao: 'apagarTudo' }).codigo, 'VALIDACAO');
  assert.equal(amb.post({}).codigo, 'VALIDACAO');
  assert.deepEqual(amb.logErros, [], 'nada de PII (nem de erro) foi para o log');
  // doPost sem postData
  const semPost = JSON.parse(amb.ctx.doPost({}).getContent());
  assert.equal(semPost.codigo, 'VALIDACAO');
});

test('corpo gigante é recusado antes de qualquer decodificação', () => {
  const amb = ambientePronto();
  const r = JSON.parse(amb.ctx.doPost({ postData: { contents: 'a'.repeat(30 * 1000 * 1000 + 1) } }).getContent());
  assert.equal(r.codigo, 'VALIDACAO');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
});

test('toda resposta é JSON com ok boolean', () => {
  const amb = ambientePronto();
  for (const saida of [amb.ctx.doGet({ parameter: {} }), amb.ctx.doPost({ postData: { contents: '{}' } })]) {
    const j = JSON.parse(saida.getContent());
    assert.equal(typeof j.ok, 'boolean');
  }
});

// ---------------------------------------------------------------- currículo e certificados (opcionais)
const doisTitulos = () => [1, 2].map((n) => ({ fieldName: 'titulo_' + n, fileName: 'Curso ' + n + '.pdf', mimeType: 'application/pdf', base64: PDF_B64 }));

test('inscrever com currículo e certificados: salva os arquivos e preenche as colunas novas; sem eles, ficam vazias', () => {
  const amb = ambientePronto();
  const r = amb.post(corpoValido({ arquivos: [...arquivosCompletos(), ...doisTitulos()] }));
  assert.equal(r.ok, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  assert.match(l.ARQ_TITULO_1_URL, /^https:\/\/drive\.example\//);
  assert.equal(l.NOME_ARQ_TITULO_2, 'titulo_2_Curso_2.pdf');
  assert.equal(l.ARQ_TITULO_3_URL, '');
  assert.equal(l.STATUS, 'ATIVA');
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).arquivos.length, 8);
  // par: quem não manda opcional
  const outro = ambientePronto();
  assert.equal(outro.post(corpoValido()).ok, true);
  assert.equal(outro.inscricoes().linhasComoObjetos()[0].ARQ_TITULO_1_URL, '');
  assert.equal(outro.pastas.find((p) => p.nome.startsWith('Maria')).arquivos.length, 6);
});

test('entrega física com certificados: grava a selfie e os opcionais', () => {
  const amb = ambientePronto();
  const r = amb.post(corpoValido({ documentDeliveryOption: 'physical', arquivos: [arquivosCompletos()[0], ...doisTitulos()] }));
  assert.equal(r.ok, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  assert.equal(l.FORMA_ENTREGA_DOCUMENTOS, 'ENTREGA_FISICA');
  assert.equal(l.ARQ_RG_URL, '');
  assert.match(l.ARQ_TITULO_2_URL, /^https:/);
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).arquivos.length, 3);
});

test('planilha que ainda NÃO tem as colunas novas: a inscrição com certificado grava assim mesmo e o arquivo fica na pasta', () => {
  const amb = ambientePronto();
  const cab = amb.inscricoes().grade[0];
  const corte = cab.indexOf('ARQ_TITULO_1_URL');
  assert.ok(corte > 0, 'controle: o cabeçalho novo tem a coluna');
  amb.inscricoes().grade.forEach((linha) => linha.splice(corte));
  const r = amb.post(corpoValido({ arquivos: [...arquivosCompletos(), ...doisTitulos()] }));
  assert.equal(r.ok, true);
  const l = amb.inscricoes().linhasComoObjetos()[0];
  assert.equal('ARQ_TITULO_1_URL' in l, false);
  assert.equal(l.STATUS, 'ATIVA');
  assert.match(l.PASTA_CANDIDATO_URL, /^https:/);
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).arquivos.length, 8);
});
