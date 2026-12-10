// Os 5 consertos da auditoria de 10/12: cada um com o PAR "recusa o proibido" + "aceita o legítimo".
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAmbiente, ambientePronto, corpoValido, CPF_A, CPF_B } from './ajuda.mjs';

const status = (amb) => amb.inscricoes().linhasComoObjetos().map((l) => [l.CPF, l.STATUS]);
const trocarLinhas = (amb) => () => { const g = amb.inscricoes().grade; [g[1], g[2]] = [g[2], g[1]]; }; // alguém ordenou a aba

// ---------------------------------------------------------------- (1) linha relida pelo protocolo

test('D: aba reordenada durante os uploads => a SUBSTITUIDA cai na linha CERTA (a do mesmo protocolo)', () => {
  const amb = ambientePronto();
  assert.equal(amb.post(corpoValido({ cpf: CPF_A })).ok, true);
  assert.equal(amb.post(corpoValido({ cpf: CPF_B, nomeCompleto: 'Joao Inventado Costa' })).ok, true);
  amb.estado.aoCriarArquivo = trocarLinhas(amb); // no meio do envio, as linhas trocam de lugar
  const r = amb.post(corpoValido({ cpf: CPF_A, confirmarSubstituicao: true }));
  assert.equal(r.ok, true);
  const por = Object.fromEntries(status(amb).map(([c, st], i, tudo) => [c + '#' + tudo.slice(0, i).filter((x) => x[0] === c).length, st]));
  assert.equal(por[CPF_B + '#0'], 'ATIVA', 'o candidato B não pode ser tocado');
  assert.equal(por[CPF_A + '#0'], 'SUBSTITUIDA');
  assert.equal(por[CPF_A + '#1'], 'ATIVA');
});

test('D: linha anterior sumiu durante os uploads => falha fechada (ERRO, pasta no lixo, ninguém marcado)', () => {
  const amb = ambientePronto();
  amb.post(corpoValido({ cpf: CPF_A }));
  amb.post(corpoValido({ cpf: CPF_B, nomeCompleto: 'Joao Inventado Costa' }));
  amb.estado.aoCriarArquivo = () => { amb.inscricoes().grade.splice(1, 1); }; // a linha de A foi apagada à mão
  const r = amb.post(corpoValido({ cpf: CPF_A, confirmarSubstituicao: true }));
  assert.equal(r.codigo, 'ERRO');
  assert.deepEqual(status(amb), [[CPF_B, 'ATIVA']], 'B intacto, nada novo gravado');
  assert.equal(amb.pastas.filter((p) => p.nome.startsWith('Maria'))[1].lixeira, true);
});

test('D: ao DESFAZER, a antiga volta a ATIVA na linha onde ela está AGORA', () => {
  const amb = ambientePronto();
  amb.post(corpoValido({ cpf: CPF_A }));
  amb.post(corpoValido({ cpf: CPF_B, nomeCompleto: 'Joao Inventado Costa' }));
  amb.inscricoes().aoGravar = trocarLinhas(amb); // troca depois de marcar e antes do appendRow que vai falhar
  amb.inscricoes().falhaAppend = true;
  const r = amb.post(corpoValido({ cpf: CPF_A, confirmarSubstituicao: true }));
  assert.equal(r.codigo, 'ERRO');
  assert.deepEqual(status(amb).sort(), [[CPF_A, 'ATIVA'], [CPF_B, 'ATIVA']].sort(), 'as duas ATIVAS, nenhuma SUBSTITUIDA à toa');
});

// ---------------------------------------------------------------- (2) appendRow grava e depois dá erro

test('E: appendRow grava e lança erro => sucesso, sem destruir pasta nem reativar a antiga', () => {
  const amb = ambientePronto();
  amb.inscricoes().falhaAppendDepois = true;
  const r = amb.post(corpoValido());
  assert.equal(r.ok, true);
  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].PROTOCOLO, r.protocolo);
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).lixeira, false, 'a linha aponta para essa pasta: não pode ir ao lixo');
  amb.inscricoes().falhaAppendDepois = false;
  assert.equal(amb.post(corpoValido()).codigo, 'JA_EXISTE', 'e a marca do cache foi gravada');
});

test('E: o mesmo numa substituição => uma só ATIVA (a nova); a antiga fica SUBSTITUIDA', () => {
  const amb = ambientePronto();
  const primeira = amb.post(corpoValido());
  amb.inscricoes().falhaAppendDepois = true;
  const r = amb.post(corpoValido({ confirmarSubstituicao: true }));
  assert.equal(r.ok, true);
  assert.equal(r.substituiuAnterior, true);
  const linhas = amb.inscricoes().linhasComoObjetos();
  assert.deepEqual(linhas.map((l) => l.STATUS), ['SUBSTITUIDA', 'ATIVA']);
  assert.equal(linhas[1].SUBSTITUI_PROTOCOLO_ANTERIOR, primeira.protocolo);
  assert.equal(amb.pastas.filter((p) => p.nome.startsWith('Maria')).every((p) => !p.lixeira), true);
});

test('E: gravou e nem dá para ler a planilha depois => na dúvida NÃO destrói (sucesso)', () => {
  const amb = ambientePronto();
  const aba = amb.inscricoes();
  aba.falhaAppendDepois = true;
  aba.aoGravar = () => { aba.falhaLeitura = true; }; // depois de gravar, a leitura quebra
  const r = amb.post(corpoValido());
  assert.equal(r.ok, true);
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).lixeira, false);
});

test('E (par): se NÃO gravou, continua desfazendo (ERRO, pasta no lixo)', () => {
  const amb = ambientePronto();
  amb.inscricoes().falhaAppend = true;
  assert.equal(amb.post(corpoValido()).codigo, 'ERRO');
  assert.equal(amb.pastas.find((p) => p.nome.startsWith('Maria')).lixeira, true);
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 0);
});

// ---------------------------------------------------------------- (3) chute de data de nascimento

const MSG_NORMAL = /Se você não fez essa inscrição, procure a Secretaria Executiva do CMDCA\.$/;
const tentar = (amb, nasc, cpf = CPF_A) => amb.post(corpoValido({ cpf, confirmarSubstituicao: true, dataNascimento: nasc }));

test('C: 5 erros de data fecham o CPF (até o acerto é recusado); a mensagem normal orienta a procurar a Secretaria', () => {
  const amb = ambientePronto();
  amb.post(corpoValido());
  for (let i = 1; i <= 5; i++) {
    const r = tentar(amb, `1990-05-${String(20 + i).padStart(2, '0')}`);
    assert.equal(r.codigo, 'NASCIMENTO_NAO_CONFERE');
    assert.match(r.mensagem, MSG_NORMAL, 'tentativa ' + i);
  }
  const bloqueada = tentar(amb, '1990-05-20'); // a data CERTA, mas o CPF já está fechado
  assert.equal(bloqueada.ok, false);
  assert.equal(bloqueada.codigo, 'NASCIMENTO_NAO_CONFERE', 'o contrato não muda');
  assert.equal(bloqueada.mensagem, 'Muitas tentativas para este CPF. Procure a Secretaria Executiva do CMDCA.');
  assert.equal(amb.inscricoes().linhasComoObjetos().length, 1, 'nada foi substituído');
  assert.equal(amb.ttls.get([...amb.cache.keys()].find((k) => k.startsWith('nasc_'))), 3600, 'janela de 1 hora');
  // o log do bloqueio existe e não traz o CPF
  assert.ok(amb.logErros.some((l) => l.includes('tentativas_nascimento')));
  assert.equal(amb.logErros.join('\n').includes(CPF_A), false);
});

test('C (par): 4 erros e depois o acerto passam; o acerto zera o contador; outro CPF não é afetado; JA_EXISTE não conta', () => {
  const amb = ambientePronto();
  amb.post(corpoValido());
  for (let i = 0; i < 4; i++) assert.equal(tentar(amb, '1991-01-01').codigo, 'NASCIMENTO_NAO_CONFERE');
  assert.equal(tentar(amb, '1990-05-20').ok, true, 'quem errou digitando e acerta, passa');
  for (let i = 0; i < 4; i++) assert.equal(tentar(amb, '1991-01-01').codigo, 'NASCIMENTO_NAO_CONFERE'); // contador recomeçou
  assert.equal(tentar(amb, '1990-05-20').ok, true);
  // 5 tentativas SEM confirmar não gastam o contador
  for (let i = 0; i < 6; i++) assert.equal(amb.post(corpoValido({ dataNascimento: '1991-01-01' })).codigo, 'JA_EXISTE');
  assert.equal(tentar(amb, '1990-05-20').ok, true);
  // fechar A não fecha B
  for (let i = 0; i < 5; i++) tentar(amb, '1991-01-01');
  assert.match(tentar(amb, '1990-05-20').mensagem, /Muitas tentativas/);
  amb.post(corpoValido({ cpf: CPF_B, nomeCompleto: 'Joao Inventado Costa' }));
  assert.equal(tentar(amb, '1990-05-20', CPF_B).ok, true);
});

test('C: o contador do modo teste não fecha o CPF real (universos separados)', () => {
  const amb = ambientePronto();
  amb.definirConfig('MODO_TESTE', 'SIM');
  amb.post(corpoValido());
  for (let i = 0; i < 5; i++) tentar(amb, '1991-01-01');
  assert.match(tentar(amb, '1990-05-20').mensagem, /Muitas tentativas/);
  amb.definirConfig('MODO_TESTE', 'NAO');
  amb.post(corpoValido());
  const r = tentar(amb, '1991-01-01');
  assert.match(r.mensagem, MSG_NORMAL, 'no real o contador começa do zero');
  assert.equal(tentar(amb, '1990-05-20').ok, true);
});

// ---------------------------------------------------------------- (4) pasta-mãe restrita

test('pasta-mãe: criada RESTRITA; segunda rodada não mexe de novo', () => {
  const amb = criarAmbiente();
  amb.preparar();
  assert.equal(amb.pastas[0].acesso, 'PRIVATE');
  assert.equal(amb.pastas[0].chamadasSharing, 1);
  amb.preparar();
  assert.equal(amb.pastas[0].chamadasSharing, 1, 'idempotente');
});

test('pasta-mãe: já existente e aberta por link é CORRIGIDA e avisa; já restrita é deixada quieta', () => {
  const amb = criarAmbiente();
  const aberta = amb.ctx.DriveApp.createFolder('Pasta antiga do dono');
  amb.props.set('PASTA_MAE_ID', aberta.getId());
  assert.equal(aberta.getSharingAccess(), 'ANYONE_WITH_LINK');
  const relato = amb.preparar().map(String);
  assert.equal(aberta.getSharingAccess(), 'PRIVATE');
  assert.ok(relato.some((l) => l.includes('corrigida para restrita')));
  const antes = aberta.chamadasSharing;
  amb.preparar();
  assert.equal(aberta.chamadasSharing, antes);
});

test('pasta-mãe: se o Drive recusar o compartilhamento, o preparar NÃO cai e avisa', () => {
  const amb = criarAmbiente();
  amb.estado.falharSharing = true;
  let relato;
  assert.doesNotThrow(() => { relato = amb.preparar().map(String); });
  assert.ok(relato.some((l) => l.startsWith('ATENÇÃO') && l.includes('restrita')));
  assert.ok(amb.props.get('PASTA_MAE_ID'), 'o resto do preparo foi feito');
  assert.ok(amb.inscricoes().grade.length >= 1);
});

// ---------------------------------------------------------------- (5) log só com etapa e tipo

test('log: só etapa e erro.name, nunca a mensagem', () => {
  const amb = ambientePronto();
  amb.estado.mensagemFalha = 'pasta Maria Exemplo da Silva - quota excedida';
  amb.estado.falharArquivoApos = 0;
  assert.equal(amb.post(corpoValido()).codigo, 'ERRO');
  assert.deepEqual(amb.logErros, ['[PSS] etapa=drive_arquivos Error']);
  // par: o erro continua identificável (etapa + tipo) para quem investiga
  assert.match(amb.logErros[0], /etapa=drive_arquivos/);
});
