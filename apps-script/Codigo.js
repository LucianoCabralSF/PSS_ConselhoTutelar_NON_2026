/**
 * PSS Conselho Tutelar 2026 (CMDCA de Nova Olinda do Norte/AM) - backend do site de inscrições.
 *
 * Web App ligado (container-bound) à planilha NOVA de 2026. A lei deste arquivo é
 * docs/DESENHO-E-CONTRATO.md. Resumo:
 *   GET  /exec                         -> status do prazo (lido da aba CONFIG a cada pedido)
 *   POST {acao:"verificarCpf", cpf}    -> {ok:true, existe}  (nada além disso)
 *   POST {acao:"inscrever", ...}       -> protocolo ou recusa com `codigo`
 *
 * Script Properties esperadas:
 *   PASTA_MAE_ID  id da pasta-mãe do Drive. Criada e gravada por prepararPlanilha(); nunca escrita no código.
 *
 * Primeira vez: abra a planilha, menu PSS > Preparar planilha (autoriza e cria abas, CONFIG e pasta).
 *
 * As funções terminadas em "_" são internas; as PURAS (sem tocar em Google) são carregadas pelos
 * testes em apps-script/testes direto deste arquivo.
 */

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

var FUSO = 'America/Manaus';
var OFFSET_MANAUS_MS = 4 * 60 * 60 * 1000; // Manaus é UTC-4 o ano todo, sem horário de verão
var DIA_MS = 24 * 60 * 60 * 1000;

var NOME_ABA_INSCRICOES = 'INSCRICOES';
var NOME_ABA_CONFIG = 'CONFIG';
var PROP_PASTA_MAE = 'PASTA_MAE_ID';

var TRAVA_ESPERA_MS = 20000;
// Marca no cache: cobre o instante em que a planilha ainda não mostra a última gravação (ver skill).
var MARCA_TTL_S = 300;

var TIPOS_ACEITOS = ['application/pdf', 'image/jpeg', 'image/png'];
var CAMPOS_ARQUIVO = ['selfie', 'rg', 'cpf', 'comprovante_residencia', 'certificado_escolaridade', 'certidoes_negativas'];
// Currículo e certificados diversos: OPCIONAIS, até 5, aceitos tanto no envio pelo site quanto na entrega física.
var CAMPOS_ARQUIVO_OPCIONAIS = ['titulo_1', 'titulo_2', 'titulo_3', 'titulo_4', 'titulo_5'];
var CAMPOS_ARQUIVO_TODOS = CAMPOS_ARQUIVO.concat(CAMPOS_ARQUIVO_OPCIONAIS);

var LIMITES = {
  maxArquivoBytes: 5 * 1024 * 1024,
  maxTotalBytes: 20 * 1024 * 1024,
  // Corte barato antes de decodificar: 20 MB em base64 = ~27,9 M caracteres, mais o resto do JSON.
  maxCorpoChars: 30 * 1000 * 1000,
  maxNomeArquivo: 200
};

// Tamanho máximo (em caracteres) por campo de texto. Recusa, não corta: cortar em silêncio muda o dado.
var LIMITES_TEXTO = {
  nomeCompleto: 120,
  rg: 25,
  estadoCivil: 30,
  email: 120,
  redeSocial: 200,
  endereco: 200,
  bairro: 80,
  escolaridade: 60,
  classificacaoAnterior: 40,
  situacaoSuplenciaAnterior: 80,
  observacoes: 1000
};

// Mesmos nomes do backend de abril (a Secretaria reconhece), com IDADE no lugar de IDADE_DECLARADA.
var COLUNAS_INSCRICOES = [
  'PROTOCOLO', 'DATA_HORA', 'NOME_COMPLETO', 'CPF', 'RG', 'DATA_NASCIMENTO', 'IDADE', 'ESTADO_CIVIL',
  'EMAIL', 'REDE_SOCIAL', 'TELEFONE', 'ENDERECO', 'BAIRRO', 'ESCOLARIDADE',
  'PARTICIPOU_PROCESSO_ANTERIOR', 'CLASSIFICACAO_ANTERIOR', 'SITUACAO_SUPLENCIA_ANTERIOR',
  'FORMA_ENTREGA_DOCUMENTOS', 'ENTREGA_FISICA_COMPROMETIDA',
  'DECLARA_TER_DISPONIBILIDADE', 'DECLARA_NOVA_MANIFESTACAO', 'DECLARA_CIENCIA_EDITAL', 'ACEITA_LGPD',
  'PASTA_CANDIDATO_NOME', 'PASTA_CANDIDATO_URL',
  'ARQ_SELFIE_URL', 'ARQ_RG_URL', 'ARQ_CPF_URL', 'ARQ_COMPROVANTE_RESIDENCIA_URL',
  'ARQ_CERTIFICADO_ESCOLARIDADE_URL', 'ARQ_CERTIDOES_NEGATIVAS_URL',
  'NOME_ARQ_SELFIE', 'NOME_ARQ_RG', 'NOME_ARQ_CPF', 'NOME_ARQ_COMPROVANTE_RESIDENCIA',
  'NOME_ARQ_CERTIFICADO_ESCOLARIDADE', 'NOME_ARQ_CERTIDOES_NEGATIVAS',
  'OBSERVACOES', 'TIPO_REGISTRO', 'STATUS', 'SUBSTITUI_PROTOCOLO_ANTERIOR',
  // Acrescentadas em 16/12/2026, no FIM, para não deslocar as colunas de quem já tem a planilha.
  'ARQ_TITULO_1_URL', 'ARQ_TITULO_2_URL', 'ARQ_TITULO_3_URL', 'ARQ_TITULO_4_URL', 'ARQ_TITULO_5_URL',
  'NOME_ARQ_TITULO_1', 'NOME_ARQ_TITULO_2', 'NOME_ARQ_TITULO_3', 'NOME_ARQ_TITULO_4', 'NOME_ARQ_TITULO_5'
];
var COLUNAS_OBRIGATORIAS = ['PROTOCOLO', 'CPF', 'DATA_NASCIMENTO', 'STATUS', 'TIPO_REGISTRO'];

var CONFIG_PADRAO = [
  ['INSCRICOES_INICIO', '11/12/2026 00:00', 'Início das inscrições, hora de Manaus. Escreva como texto: dd/MM/aaaa HH:mm'],
  ['INSCRICOES_FIM', '17/12/2026 23:59', 'Fim das inscrições, hora de Manaus. Só a data (dd/MM/aaaa) vale até 23:59:59 daquele dia'],
  ['ENTREGA_DOCUMENTOS_ATE', '17/12/2026', 'Prazo da entrega física dos documentos (aparece na página e no comprovante)'],
  ['MODO_TESTE', 'NAO', 'SIM = ignora o prazo e marca as linhas como TESTE. Deixe NAO no dia a dia']
];

// ---------------------------------------------------------------------------------------------
// Funções PURAS (não tocam em Google). Os testes carregam estas direto deste arquivo.
// ---------------------------------------------------------------------------------------------

function ehData_(v) {
  // Object.prototype.toString em vez de instanceof: funciona também entre contextos (testes em vm).
  return Object.prototype.toString.call(v) === '[object Date]';
}

function soDigitos_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/\D/g, '');
}

/** CPF com dígitos verificadores. Recusa sequências repetidas (111.111.111-11 passa na conta e não existe). */
function cpfValido_(cpf) {
  var d = soDigitos_(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (var t = 9; t < 11; t++) {
    var soma = 0;
    for (var i = 0; i < t; i++) soma += Number(d.charAt(i)) * (t + 1 - i);
    var dv = ((soma * 10) % 11) % 10;
    if (dv !== Number(d.charAt(t))) return false;
  }
  return true;
}

/**
 * Texto que começa com = + - @ (ou tab/CR) viraria fórmula na planilha. Apóstrofo na frente.
 * Aplicado a QUALQUER string na hora de montar a linha, não a uma lista de campos.
 */
function neutralizarFormula_(v) {
  if (typeof v !== 'string' || v === '') return v;
  return /^[\t\r]|^\s*[=+\-@]/.test(v) ? "'" + v : v;
}

function isoManaus_(ms) {
  return new Date(ms - OFFSET_MANAUS_MS).toISOString().slice(0, 19) + '-04:00';
}

function diaManaus_(ms) {
  return new Date(ms - OFFSET_MANAUS_MS).toISOString().slice(0, 10);
}

function dataHoraBR_(ms) {
  var s = new Date(ms - OFFSET_MANAUS_MS).toISOString(); // aaaa-MM-ddTHH:mm:ss.sssZ
  return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) + ' ' + s.slice(11, 19);
}

function carimboCompacto_(ms) {
  return new Date(ms - OFFSET_MANAUS_MS).toISOString().slice(0, 19).replace(/[-:T]/g, '');
}

/**
 * Lê uma data da CONFIG. A célula pode vir como Date (o Sheets converteu) ou como texto
 * dd/MM/aaaa ou dd/MM/aaaa HH:mm. Sempre -04:00. Devolve milissegundos UTC ou null se ilegível.
 * ehFim: só data = vale até 23:59:59; com hora (HH:mm) = vale até o fim daquele minuto.
 */
function lerDataConfig_(valor, ehFim) {
  var ms;
  var semHora;
  if (ehData_(valor)) {
    ms = valor.getTime();
    if (isNaN(ms)) return null;
    // Célula só de hora vira Date em 1899; lixo parecido também. Prazo de 2026 nunca é anterior a 2000.
    if (ms < Date.UTC(2000, 0, 1)) return null;
    var desdeMeiaNoite = (((ms - OFFSET_MANAUS_MS) % DIA_MS) + DIA_MS) % DIA_MS;
    semHora = desdeMeiaNoite === 0;
    if (!semHora && ehFim && desdeMeiaNoite % 60000 === 0) ms += 59000;
  } else if (typeof valor === 'string') {
    var m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?\s*$/.exec(valor);
    if (!m) return null;
    var dia = Number(m[1]);
    var mes = Number(m[2]);
    var ano = Number(m[3]);
    var hora = m[4] === undefined ? 0 : Number(m[4]);
    var min = m[5] === undefined ? 0 : Number(m[5]);
    semHora = m[4] === undefined;
    if (ano < 2000 || mes < 1 || mes > 12 || hora > 23 || min > 59) return null;
    var conferencia = new Date(Date.UTC(ano, mes - 1, dia));
    if (conferencia.getUTCMonth() !== mes - 1 || conferencia.getUTCDate() !== dia) return null; // 31/02 etc.
    ms = Date.UTC(ano, mes - 1, dia, hora, min) + OFFSET_MANAUS_MS;
    if (ehFim && !semHora) ms += 59000;
  } else {
    return null;
  }
  if (ehFim && semHora) ms += DIA_MS - 1000;
  return ms;
}

/**
 * Decide a situação do prazo. `config` = valores crus da aba CONFIG por chave.
 * Falha FECHADA: qualquer valor de prazo ausente/ilegível = "indisponivel" (fechado).
 * Só MODO_TESTE = SIM (exato) abre fora do prazo.
 */
function decidirPeriodo_(config, agoraMs) {
  config = config || {};
  var bruto = config.MODO_TESTE;
  var modoTeste = String(bruto === null || bruto === undefined ? '' : bruto).trim().toUpperCase() === 'SIM';
  var inicio = lerDataConfig_(config.INSCRICOES_INICIO, false);
  var fim = lerDataConfig_(config.INSCRICOES_FIM, true);
  var problemas = [];
  var avisos = [];
  if (inicio === null) problemas.push('INSCRICOES_INICIO ausente ou ilegível');
  if (fim === null) problemas.push('INSCRICOES_FIM ausente ou ilegível');
  if (inicio !== null && fim !== null && inicio > fim) problemas.push('INSCRICOES_INICIO é depois de INSCRICOES_FIM');

  var entregaMs = lerDataConfig_(config.ENTREGA_DOCUMENTOS_ATE, false);
  var entrega = entregaMs === null ? '' : diaManaus_(entregaMs);
  if (entregaMs === null) avisos.push('ENTREGA_DOCUMENTOS_ATE ausente ou ilegível (não fecha as inscrições, mas a página fica sem o prazo da entrega física)');

  var situacao;
  if (problemas.length) situacao = 'indisponivel';
  else if (agoraMs < inicio) situacao = 'antes';
  else if (agoraMs > fim) situacao = 'encerrado';
  else situacao = 'aberto';

  return {
    situacao: situacao,
    aberto: situacao === 'aberto' || modoTeste,
    modoTeste: modoTeste,
    inicioMs: problemas.length ? null : inicio,
    fimMs: problemas.length ? null : fim,
    entregaDocumentosAte: entrega,
    configErro: problemas.join('; '),
    avisos: avisos
  };
}

/** Monta exatamente o JSON do GET do contrato. */
function montarStatus_(periodo, agoraMs) {
  return {
    ok: true,
    agora: isoManaus_(agoraMs),
    periodo: {
      inicio: periodo.inicioMs === null ? '' : isoManaus_(periodo.inicioMs),
      fim: periodo.fimMs === null ? '' : isoManaus_(periodo.fimMs),
      entregaDocumentosAte: periodo.entregaDocumentosAte,
      situacao: periodo.situacao,
      aberto: periodo.aberto,
      modoTeste: periodo.modoTeste
    },
    limites: {
      maxArquivoBytes: LIMITES.maxArquivoBytes,
      maxTotalBytes: LIMITES.maxTotalBytes,
      tiposAceitos: TIPOS_ACEITOS.slice()
    },
    configErro: periodo.configErro
  };
}

function mensagemForaDoPeriodo_(periodo) {
  if (periodo.situacao === 'antes') return 'As inscrições ainda não foram abertas.';
  if (periodo.situacao === 'encerrado') return 'As inscrições estão encerradas.';
  return 'As inscrições estão indisponíveis no momento. Tente novamente mais tarde.';
}

/** Texto em português do menu "Ver situação do prazo": o que o status devolveria. */
function descreverSituacao_(periodo, agoraMs) {
  var rotulo = { antes: 'AINDA NÃO ABRIU', aberto: 'ABERTO', encerrado: 'ENCERRADO', indisponivel: 'FECHADO (configuração ilegível)' };
  var linhas = [];
  linhas.push('Agora (Manaus): ' + dataHoraBR_(agoraMs));
  linhas.push('Situação das inscrições: ' + (rotulo[periodo.situacao] || periodo.situacao));
  if (periodo.inicioMs !== null) linhas.push('Início: ' + dataHoraBR_(periodo.inicioMs).slice(0, 16));
  if (periodo.fimMs !== null) linhas.push('Fim: ' + dataHoraBR_(periodo.fimMs).slice(0, 16));
  linhas.push('Entrega dos documentos até: ' + (periodo.entregaDocumentosAte ? periodo.entregaDocumentosAte.split('-').reverse().join('/') : '(não informado)'));
  linhas.push('Modo teste: ' + (periodo.modoTeste ? 'SIM (o site aceita inscrições fora do prazo e marca TESTE)' : 'NÃO'));
  linhas.push('O site está ' + (periodo.aberto ? 'ACEITANDO' : 'RECUSANDO') + ' inscrições agora.');
  if (periodo.configErro) linhas.push('PROBLEMA NA CONFIG: ' + periodo.configErro);
  periodo.avisos.forEach(function (a) { linhas.push('Aviso: ' + a); });
  return linhas.join('\n');
}

/** Data de nascimento aaaa-MM-dd real, não futura. Devolve {ok, iso} ou {ok:false}. */
function lerNascimento_(valor, agoraMs) {
  if (typeof valor !== 'string') return { ok: false };
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor.trim());
  if (!m) return { ok: false };
  var ano = Number(m[1]);
  var mes = Number(m[2]);
  var dia = Number(m[3]);
  var conferencia = new Date(Date.UTC(ano, mes - 1, dia));
  if (ano < 1900 || conferencia.getUTCMonth() !== mes - 1 || conferencia.getUTCDate() !== dia) return { ok: false };
  var iso = m[1] + '-' + m[2] + '-' + m[3];
  if (iso > diaManaus_(agoraMs)) return { ok: false };
  return { ok: true, iso: iso };
}

/** Idade completa em anos no dia de hoje em Manaus. A página não manda idade; quem calcula é o backend. */
function calcularIdade_(nascIso, agoraMs) {
  var n = nascIso.split('-').map(Number);
  var h = diaManaus_(agoraMs).split('-').map(Number);
  var idade = h[0] - n[0];
  if (h[1] < n[1] || (h[1] === n[1] && h[2] < n[2])) idade--;
  return idade;
}

/** Nascimento como veio da célula (texto ISO, ou Date se alguém editou à mão) -> aaaa-MM-dd. */
function nascimentoDaCelula_(v) {
  if (ehData_(v) && !isNaN(v.getTime())) return diaManaus_(v.getTime());
  return String(v === null || v === undefined ? '' : v).trim();
}

/** CPF da célula: texto, ou número se alguém editou à mão (e perdeu o zero à esquerda). */
function cpfDaCelula_(v) {
  var d = soDigitos_(v);
  if (typeof v === 'number' && d.length > 0 && d.length < 11) d = ('00000000000' + d).slice(-11);
  return d;
}

/** Tipo real pelos PRIMEIROS BYTES (aceita bytes com sinal, como o Apps Script devolve). */
function tipoPorPrimeirosBytes_(bytes) {
  if (!bytes || bytes.length < 4) return null;
  var b = [];
  for (var i = 0; i < Math.min(bytes.length, 8); i++) b.push(bytes[i] & 0xff);
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf'; // %PDF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  return null;
}

function tamanhoBase64_(b64) {
  var pad = b64.length >= 2 && b64.charAt(b64.length - 1) === '=' ? (b64.charAt(b64.length - 2) === '=' ? 2 : 1) : 0;
  return (b64.length / 4) * 3 - pad;
}

function extensaoDoTipo_(mime) {
  return mime === 'application/pdf' ? 'pdf' : (mime === 'image/png' ? 'png' : 'jpg');
}

/** Nome de arquivo seguro: sem caminho, sem acento, só [A-Za-z0-9._-], extensão pelo tipo REAL. */
function normalizarNomeArquivo_(nome, campo, mime) {
  var base = String(nome || '').split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]{1,5}$/, '');
  base = base.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 60);
  return campo + '_' + (base || 'arquivo') + '.' + extensaoDoTipo_(mime);
}

function nomePastaSeguro_(nome) {
  return String(nome || '').replace(/[\u0000-\u001F\\/:*?"<>|#%{}~&]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function limparTexto_(v, multilinha) {
  // Tira caracteres de controle (menos \n em campo multilinha) e espaço nas pontas.
  var re = multilinha ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return String(v).replace(re, ' ').trim();
}

function recusa_(codigo, mensagem, campo) {
  var r = { ok: false, codigo: codigo, mensagem: mensagem };
  if (campo) r.campo = campo;
  return r;
}

/**
 * Valida o corpo do `inscrever` inteiro. Não toca em Google, exceto Utilities.base64Decode
 * (só nos primeiros 16 caracteres de cada arquivo, para conferir os bytes).
 * Devolve {ok:true, dados} ou {ok:false, codigo:'VALIDACAO', mensagem, campo}.
 * Os campos `modoTeste`, `idadeDeclarada` e `protocoloAnteriorSubstituido` NÃO são lidos: o backend ignora.
 */
function validarInscricao_(corpo, agoraMs) {
  function falha(mensagem, campo) { return { ok: false, codigo: 'VALIDACAO', mensagem: mensagem, campo: campo }; }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return falha('Corpo da inscrição inválido.');

  var d = {};
  var textos = [
    ['nomeCompleto', 'Nome completo', true, false],
    ['rg', 'RG', true, false],
    ['estadoCivil', 'Estado civil', true, false],
    ['email', 'E-mail', true, false],
    ['redeSocial', 'Instagram ou Facebook', false, false], // opcional desde 16/12/2026: nem todo candidato tem
    ['endereco', 'Endereço', true, false],
    ['bairro', 'Bairro', true, false],
    ['escolaridade', 'Escolaridade', true, false],
    ['classificacaoAnterior', 'Classificação anterior', false, false],
    ['situacaoSuplenciaAnterior', 'Situação de suplência anterior', true, false],
    ['observacoes', 'Observações', false, true]
  ];
  for (var i = 0; i < textos.length; i++) {
    var campo = textos[i][0];
    var rotulo = textos[i][1];
    var obrigatorio = textos[i][2];
    var bruto = corpo[campo];
    if (bruto === undefined || bruto === null || bruto === '') {
      if (obrigatorio) return falha('Campo obrigatório: ' + rotulo + '.', campo);
      d[campo] = '';
      continue;
    }
    if (typeof bruto !== 'string') return falha('Campo inválido: ' + rotulo + '.', campo);
    var limpo = limparTexto_(bruto, textos[i][3]);
    if (!limpo && obrigatorio) return falha('Campo obrigatório: ' + rotulo + '.', campo);
    if (limpo.length > LIMITES_TEXTO[campo]) {
      return falha(rotulo + ' pode ter no máximo ' + LIMITES_TEXTO[campo] + ' caracteres.', campo);
    }
    d[campo] = limpo;
  }

  if (typeof corpo.cpf !== 'string' && typeof corpo.cpf !== 'number') return falha('Informe o CPF.', 'cpf');
  if (!/^[0-9.\-\s]+$/.test(String(corpo.cpf)) || !cpfValido_(corpo.cpf)) return falha('CPF inválido.', 'cpf');
  d.cpf = soDigitos_(corpo.cpf);

  var fone = soDigitos_(corpo.telefone);
  if (typeof corpo.telefone !== 'string' || fone.length < 10 || fone.length > 11) {
    return falha('Telefone inválido. Informe DDD e número (10 ou 11 dígitos).', 'telefone');
  }
  d.telefone = fone;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return falha('E-mail inválido.', 'email');
  var rede = String(d.redeSocial || '').toLowerCase();
  if (rede && rede.indexOf('instagram.com/') === -1 && rede.indexOf('facebook.com/') === -1) {
    return falha('Informe um link válido de Instagram ou Facebook.', 'redeSocial');
  }

  var nasc = lerNascimento_(corpo.dataNascimento, agoraMs);
  if (!nasc.ok) return falha('Data de nascimento inválida.', 'dataNascimento');
  d.dataNascimento = nasc.iso;
  d.idade = calcularIdade_(nasc.iso, agoraMs);
  if (d.idade > 120) return falha('Data de nascimento inválida.', 'dataNascimento');

  if (typeof corpo.participouProcessoAnterior !== 'boolean') return falha('Informe se participou do processo anterior.', 'participouProcessoAnterior');
  d.participouProcessoAnterior = corpo.participouProcessoAnterior;

  var declaracoes = [
    ['declaraDisponibilidade', 'É obrigatório aceitar o termo de disponibilidade.'],
    ['declaraNovaManifestacao', 'É obrigatório aceitar a declaração de nova manifestação.'],
    ['declaraCienciaEdital', 'É obrigatório aceitar a ciência do edital.'],
    ['aceitaLgpd', 'É obrigatório aceitar o tratamento de dados pessoais.']
  ];
  for (var j = 0; j < declaracoes.length; j++) {
    if (corpo[declaracoes[j][0]] !== true) return falha(declaracoes[j][1], declaracoes[j][0]);
    d[declaracoes[j][0]] = true;
  }

  if (corpo.documentDeliveryOption !== 'upload' && corpo.documentDeliveryOption !== 'physical') {
    return falha('Informe a forma de entrega dos documentos.', 'documentDeliveryOption');
  }
  d.documentDeliveryOption = corpo.documentDeliveryOption;
  d.confirmarSubstituicao = corpo.confirmarSubstituicao === true;

  var arq = validarArquivos_(corpo.arquivos, d.documentDeliveryOption);
  if (!arq.ok) return arq;
  d.arquivos = arq.itens;

  return { ok: true, dados: d };
}

/** Confere tipo declarado, PRIMEIROS BYTES e tamanho (por arquivo e total). Não devolve o conteúdo. */
function validarArquivos_(arquivos, opcao) {
  function falha(mensagem, campo) { return { ok: false, codigo: 'VALIDACAO', mensagem: mensagem, campo: campo }; }
  if (!Array.isArray(arquivos)) return falha('Envie os documentos.', 'arquivos');
  if (arquivos.length > CAMPOS_ARQUIVO_TODOS.length * 2) return falha('Arquivos demais no envio.', 'arquivos');
  var exigidos = opcao === 'physical' ? ['selfie'] : CAMPOS_ARQUIVO;
  var itens = [];
  var vistos = {};
  var total = 0;
  for (var i = 0; i < arquivos.length; i++) {
    var a = arquivos[i];
    if (!a || typeof a !== 'object') return falha('Arquivo inválido.', 'arquivos');
    var campo = a.fieldName;
    if (CAMPOS_ARQUIVO_TODOS.indexOf(campo) === -1) return falha('Tipo de documento não permitido.', 'arquivos');
    // Entrega física: dos obrigatórios só a selfie conta (o resto é ignorado); os opcionais valem sempre.
    if (exigidos.indexOf(campo) === -1 && CAMPOS_ARQUIVO_OPCIONAIS.indexOf(campo) === -1) continue;
    if (vistos[campo]) return falha('Documento repetido: ' + campo + '.', campo);
    vistos[campo] = true;
    if (typeof a.fileName !== 'string' || !a.fileName.trim() || a.fileName.length > LIMITES.maxNomeArquivo) {
      return falha('Nome de arquivo inválido em ' + campo + '.', campo);
    }
    if (TIPOS_ACEITOS.indexOf(a.mimeType) === -1) return falha('Tipo de arquivo não aceito em ' + campo + '. Envie PDF, JPG ou PNG.', campo);
    if (campo === 'selfie' && a.mimeType === 'application/pdf') return falha('A selfie deve ser enviada em JPG ou PNG.', campo);
    if (typeof a.base64 !== 'string' || !a.base64) return falha('Arquivo vazio em ' + campo + '.', campo);
    if (a.base64.length % 4 !== 0) return falha('Arquivo corrompido em ' + campo + '.', campo);
    var tamanho = tamanhoBase64_(a.base64);
    if (tamanho <= 0) return falha('Arquivo vazio em ' + campo + '.', campo);
    if (tamanho > LIMITES.maxArquivoBytes) return falha('O arquivo de ' + campo + ' passa de 5 MB.', campo);
    total += tamanho;
    if (total > LIMITES.maxTotalBytes) return falha('O total dos arquivos passa de 20 MB.', 'arquivos');
    if (!/^[A-Za-z0-9+\/]*={0,2}$/.test(a.base64)) return falha('Arquivo corrompido em ' + campo + '.', campo);
    var real = tipoPorPrimeirosBytes_(Utilities.base64Decode(a.base64.substring(0, 16)));
    if (real !== a.mimeType) return falha('O conteúdo do arquivo de ' + campo + ' não é ' + extensaoDoTipo_(a.mimeType).toUpperCase() + ' de verdade.', campo);
    itens.push({ fieldName: campo, fileName: a.fileName, mimeType: real, base64: a.base64, tamanho: tamanho });
  }
  for (var k = 0; k < exigidos.length; k++) {
    if (!vistos[exigidos[k]]) return falha('Documento obrigatório ausente: ' + exigidos[k] + '.', exigidos[k]);
  }
  return { ok: true, itens: itens };
}

/**
 * Monta a linha na ORDEM DO CABEÇALHO DA ABA (por nome, nunca por índice fixo) e neutraliza
 * toda string contra fórmula. Coluna que o código não conhece fica vazia.
 */
function montarLinha_(cabecalho, valores) {
  return cabecalho.map(function (nome) {
    var v = valores[nome];
    if (v === undefined || v === null) return '';
    return typeof v === 'string' ? neutralizarFormula_(v) : String(v);
  });
}

function gerarProtocolo_(agoraMs) {
  return 'PSS-CT-2026-' + carimboCompacto_(agoraMs) + '-' + (1000 + Math.floor(Math.random() * 9000));
}

function sim_(b) { return b ? 'SIM' : 'NAO'; }

// ---------------------------------------------------------------------------------------------
// Saída e erros
// ---------------------------------------------------------------------------------------------

function saidaJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Log SEM dado pessoal: SÓ a etapa e o tipo do erro (erro.name). Nunca erro.message: mensagem de
 * Drive/Sheets/JSON pode carregar nome de pasta, de candidato ou pedaço do corpo (auditoria 10/12).
 */
function registrarErro_(etapa, erro) {
  console.error('[PSS] etapa=' + etapa + ' ' + ((erro && erro.name) || 'Error'));
}

var MSG_ERRO_GENERICA = 'Não foi possível concluir agora. Tente novamente em instantes. Se o problema continuar, procure a Secretaria.';

// ---------------------------------------------------------------------------------------------
// Planilha: leitura
// ---------------------------------------------------------------------------------------------

/** CONFIG -> {CHAVE: valor cru}. Chave repetida com valores diferentes vira '' (ambíguo = ilegível = fechado). */
function lerConfig_(ss) {
  var aba = ss.getSheetByName(NOME_ABA_CONFIG);
  var cfg = {};
  if (!aba || aba.getLastRow() < 1) return cfg;
  var linhas = aba.getRange(1, 1, aba.getLastRow(), 2).getValues();
  linhas.forEach(function (l) {
    var chave = String(l[0]).trim().toUpperCase();
    if (!chave) return;
    if (Object.prototype.hasOwnProperty.call(cfg, chave)) {
      if (String(cfg[chave]) !== String(l[1])) cfg[chave] = '';
    } else {
      cfg[chave] = l[1];
    }
  });
  return cfg;
}

function lerPeriodo_(ss, agoraMs) {
  return decidirPeriodo_(lerConfig_(ss), agoraMs);
}

function mapaDeColunas_(cabecalho) {
  var m = {};
  cabecalho.forEach(function (nome, i) { if (nome && !(nome in m)) m[nome] = i; });
  return m;
}

function lerCabecalho_(aba) {
  var n = aba.getLastColumn();
  if (n < 1) return [];
  return aba.getRange(1, 1, 1, n).getValues()[0].map(function (c) { return String(c).trim(); });
}

/** Abre a aba de inscrições e confere as colunas de que o código depende. */
function abrirInscricoes_(ss) {
  var aba = ss.getSheetByName(NOME_ABA_INSCRICOES);
  if (!aba) throw new Error('aba INSCRICOES inexistente (rode prepararPlanilha)');
  var cabecalho = lerCabecalho_(aba);
  var idx = mapaDeColunas_(cabecalho);
  COLUNAS_OBRIGATORIAS.forEach(function (c) {
    if (!(c in idx)) throw new Error('coluna ausente na aba INSCRICOES: ' + c);
  });
  return { aba: aba, cabecalho: cabecalho, idx: idx };
}

/** Linhas ATIVAS deste CPF no "universo" certo: modo teste só enxerga TESTE; modo normal nunca enxerga TESTE. */
function acharAtivas_(ins, cpf, teste) {
  var ultima = ins.aba.getLastRow();
  if (ultima < 2) return [];
  var dados = ins.aba.getRange(2, 1, ultima - 1, ins.cabecalho.length).getValues();
  var achadas = [];
  for (var i = 0; i < dados.length; i++) {
    var l = dados[i];
    if (cpfDaCelula_(l[ins.idx.CPF]) !== cpf) continue;
    if (String(l[ins.idx.STATUS]).trim().toUpperCase() !== 'ATIVA') continue;
    var ehTeste = String(l[ins.idx.TIPO_REGISTRO]).trim().toUpperCase() === 'TESTE';
    if (ehTeste !== teste) continue;
    achadas.push({ linha: i + 2, protocolo: String(l[ins.idx.PROTOCOLO]), nascimento: nascimentoDaCelula_(l[ins.idx.DATA_NASCIMENTO]) });
  }
  return achadas;
}

/**
 * Número da linha de um protocolo (qualquer status), conferindo o CPF. 0 se não achar.
 * A linha NUNCA é guardada de uma leitura antiga: alguém pode ter ordenado/inserido/apagado linha da aba
 * no meio do envio (uploads levam segundos). Quem for escrever numa linha antiga relê por aqui logo antes.
 */
function linhaDoProtocolo_(ins, protocolo, cpf) {
  var ultima = ins.aba.getLastRow();
  if (ultima < 2) return 0;
  var dados = ins.aba.getRange(2, 1, ultima - 1, ins.cabecalho.length).getValues();
  for (var i = 0; i < dados.length; i++) {
    if (String(dados[i][ins.idx.PROTOCOLO]) === protocolo && cpfDaCelula_(dados[i][ins.idx.CPF]) === cpf) return i + 2;
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Cache: a segunda guarda contra duplicata (a trava sozinha não basta; ver skill, medido)
// ---------------------------------------------------------------------------------------------

function chaveMarca_(cpf, teste) { return 'ins_' + (teste ? 'T' : 'R') + '_' + cpf; }

function lerMarca_(cpf, teste) {
  try {
    var bruto = CacheService.getScriptCache().get(chaveMarca_(cpf, teste));
    return bruto ? JSON.parse(bruto) : null;
  } catch (e) {
    registrarErro_('cache_ler', e);
    return null;
  }
}

function gravarMarca_(cpf, teste, protocolo, nascimento) {
  try {
    CacheService.getScriptCache().put(chaveMarca_(cpf, teste), JSON.stringify({ protocolo: protocolo, nascimento: nascimento }), MARCA_TTL_S);
  } catch (e) {
    registrarErro_('cache_gravar', e);
  }
}

// Quem tenta substituir a inscrição de um CPF "chutando" o nascimento: 5 erros por hora e o CPF fecha.
var MAX_ERROS_NASCIMENTO = 5;
var ERROS_NASCIMENTO_TTL_S = 3600;

function chaveErros_(cpf, teste) { return 'nasc_' + (teste ? 'T' : 'R') + '_' + cpf; }

function lerErrosNascimento_(cpf, teste) {
  try {
    return Number(CacheService.getScriptCache().get(chaveErros_(cpf, teste))) || 0;
  } catch (e) {
    registrarErro_('cache_ler_erros', e); // sem cache não há como contar: não trava o candidato legítimo
    return 0;
  }
}

function somarErroNascimento_(cpf, teste) {
  try {
    // Janela deslizante: cada erro renova a hora.
    CacheService.getScriptCache().put(chaveErros_(cpf, teste), String(lerErrosNascimento_(cpf, teste) + 1), ERROS_NASCIMENTO_TTL_S);
  } catch (e) {
    registrarErro_('cache_gravar_erros', e);
  }
}

function zerarErrosNascimento_(cpf, teste) {
  try { CacheService.getScriptCache().remove(chaveErros_(cpf, teste)); } catch (e) { registrarErro_('cache_zerar_erros', e); }
}

/**
 * A inscrição ativa do CPF, juntando planilha e marca do cache. Se a marca é mais nova que o que a
 * planilha mostra, vale a marca (a planilha ainda não refletiu a gravação anterior).
 * Devolve null, ou {protocolo, nascimento, linha|null}.
 */
function ativaDoCpf_(ins, cpf, teste) {
  var achadas = acharAtivas_(ins, cpf, teste);
  var ativa = achadas.length ? achadas[achadas.length - 1] : null; // se houver mais de uma (manual), vale a mais recente
  var marca = lerMarca_(cpf, teste);
  if (marca && (!ativa || ativa.protocolo !== marca.protocolo)) {
    return { protocolo: marca.protocolo, nascimento: marca.nascimento, linha: null };
  }
  return ativa;
}

// ---------------------------------------------------------------------------------------------
// Web App
// ---------------------------------------------------------------------------------------------

function doGet(e) {
  try {
    // Nenhum parâmetro de URL liga teste ou muda comportamento: só existe "status".
    var acao = e && e.parameter && e.parameter.action;
    if (acao && acao !== 'status') return saidaJson_(recusa_('ACAO_INVALIDA', 'Ação desconhecida.'));
    var agora = Date.now();
    var periodo = lerPeriodo_(SpreadsheetApp.getActiveSpreadsheet(), agora);
    return saidaJson_(montarStatus_(periodo, agora));
  } catch (erro) {
    registrarErro_('doGet', erro);
    return saidaJson_(recusa_('ERRO', MSG_ERRO_GENERICA));
  }
}

function doPost(e) {
  try {
    var contents = e && e.postData && e.postData.contents;
    if (typeof contents !== 'string' || !contents) return saidaJson_(recusa_('VALIDACAO', 'Pedido sem conteúdo.'));
    if (contents.length > LIMITES.maxCorpoChars) return saidaJson_(recusa_('VALIDACAO', 'O envio é grande demais. Reduza os arquivos.'));
    var corpo;
    try {
      corpo = JSON.parse(contents);
    } catch (_) {
      return saidaJson_(recusa_('VALIDACAO', 'Pedido ilegível.')); // sem logar: a mensagem do parse traz pedaço do corpo
    }
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return saidaJson_(recusa_('VALIDACAO', 'Pedido inválido.'));
    if (corpo.acao === 'verificarCpf') return saidaJson_(verificarCpf_(corpo));
    if (corpo.acao === 'inscrever') return saidaJson_(inscrever_(corpo));
    return saidaJson_(recusa_('VALIDACAO', 'Ação desconhecida.', 'acao'));
  } catch (erro) {
    registrarErro_('doPost', erro);
    return saidaJson_(recusa_('ERRO', MSG_ERRO_GENERICA));
  }
}

function verificarCpf_(corpo) {
  if ((typeof corpo.cpf !== 'string' && typeof corpo.cpf !== 'number') ||
      !/^[0-9.\-\s]+$/.test(String(corpo.cpf)) || !cpfValido_(corpo.cpf)) {
    return recusa_('VALIDACAO', 'CPF inválido.', 'cpf');
  }
  var cpf = soDigitos_(corpo.cpf);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var periodo = lerPeriodo_(ss, Date.now());
  if (!periodo.aberto) return recusa_('FORA_DO_PERIODO', mensagemForaDoPeriodo_(periodo));
  // Só o booleano. Nenhum nome, e-mail, telefone, protocolo ou link de terceiros.
  return { ok: true, existe: ativaDoCpf_(abrirInscricoes_(ss), cpf, periodo.modoTeste) !== null };
}

function inscrever_(corpo) {
  var agora = Date.now();
  var v = validarInscricao_(corpo, agora);
  if (!v.ok) return recusa_('VALIDACAO', v.mensagem, v.campo);
  var d = v.dados;

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var periodo = lerPeriodo_(ss, agora);
  if (!periodo.aberto) return recusa_('FORA_DO_PERIODO', mensagemForaDoPeriodo_(periodo));
  var teste = periodo.modoTeste;

  var trava = LockService.getScriptLock();
  try {
    trava.waitLock(TRAVA_ESPERA_MS);
  } catch (_) {
    return recusa_('OCUPADO', 'Muitas pessoas estão se inscrevendo agora. Tente de novo em um minuto.');
  }

  var etapa = 'abrir_planilha';
  var pasta = null;
  var antigaMarcada = null; // PROTOCOLO da antiga que viramos SUBSTITUIDA (a linha é relida na hora de desfazer)
  var protocolo = null;
  var ativa = null;
  var ins = null;
  try {
    ins = abrirInscricoes_(ss);

    // Conferência de duplicidade DENTRO da trava (e com a marca do cache: ver ativaDoCpf_).
    etapa = 'conferir_cpf';
    ativa = ativaDoCpf_(ins, d.cpf, teste);
    if (ativa && !d.confirmarSubstituicao) {
      return recusa_('JA_EXISTE', 'Já existe uma inscrição ativa para este CPF. Para substituí-la, confirme a substituição.');
    }
    if (ativa) {
      // Substituir exige provar que é a pessoa: a data de nascimento da inscrição anterior.
      // Chute de data é limitado por CPF (dentro da trava, então o contador não corre).
      if (lerErrosNascimento_(d.cpf, teste) >= MAX_ERROS_NASCIMENTO) {
        console.error('[PSS] etapa=tentativas_nascimento limite atingido (CPF não registrado)');
        return recusa_('NASCIMENTO_NAO_CONFERE', 'Muitas tentativas para este CPF. Procure a Secretaria Executiva do CMDCA.', 'dataNascimento');
      }
      if (ativa.nascimento !== d.dataNascimento) {
        somarErroNascimento_(d.cpf, teste);
        return recusa_('NASCIMENTO_NAO_CONFERE', 'A data de nascimento não confere com a da inscrição anterior. Se você não fez essa inscrição, procure a Secretaria Executiva do CMDCA.', 'dataNascimento');
      }
      zerarErrosNascimento_(d.cpf, teste); // acertou: quem acerta já tem a data; o contador de quem errou digitando recomeça
      if (!ativa.linha) {
        // A planilha ainda não mostra a linha anterior (só o cache sabe dela). Dá um instante e olha de novo.
        SpreadsheetApp.flush();
        Utilities.sleep(1500);
        var denovo = acharAtivas_(ins, d.cpf, teste).filter(function (a) { return a.protocolo === ativa.protocolo; });
        if (!denovo.length) return recusa_('OCUPADO', 'Muitas pessoas estão se inscrevendo agora. Tente de novo em um minuto.');
        ativa.linha = denovo[0].linha;
      }
    }

    protocolo = gerarProtocolo_(agora);

    etapa = 'drive_pasta';
    pasta = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty(PROP_PASTA_MAE))
      .createFolder((teste ? 'TESTE - ' : '') + nomePastaSeguro_(d.nomeCompleto) + ' - ' + protocolo);

    etapa = 'drive_arquivos';
    var salvos = {};
    d.arquivos.forEach(function (a) {
      var nome = normalizarNomeArquivo_(a.fileName, a.fieldName, a.mimeType);
      var arq = pasta.createFile(Utilities.newBlob(Utilities.base64Decode(a.base64), a.mimeType, nome));
      salvos[a.fieldName] = { url: arq.getUrl(), nome: nome };
    });

    etapa = 'montar_linha';
    var vals = {
      PROTOCOLO: protocolo,
      DATA_HORA: dataHoraBR_(agora),
      NOME_COMPLETO: d.nomeCompleto,
      CPF: d.cpf,
      RG: d.rg,
      DATA_NASCIMENTO: d.dataNascimento,
      IDADE: d.idade,
      ESTADO_CIVIL: d.estadoCivil,
      EMAIL: d.email,
      REDE_SOCIAL: d.redeSocial,
      TELEFONE: d.telefone,
      ENDERECO: d.endereco,
      BAIRRO: d.bairro,
      ESCOLARIDADE: d.escolaridade,
      PARTICIPOU_PROCESSO_ANTERIOR: sim_(d.participouProcessoAnterior),
      CLASSIFICACAO_ANTERIOR: d.classificacaoAnterior,
      SITUACAO_SUPLENCIA_ANTERIOR: d.situacaoSuplenciaAnterior,
      FORMA_ENTREGA_DOCUMENTOS: d.documentDeliveryOption === 'physical' ? 'ENTREGA_FISICA' : 'UPLOAD',
      ENTREGA_FISICA_COMPROMETIDA: sim_(d.documentDeliveryOption === 'physical'),
      DECLARA_TER_DISPONIBILIDADE: 'SIM',
      DECLARA_NOVA_MANIFESTACAO: 'SIM',
      DECLARA_CIENCIA_EDITAL: 'SIM',
      ACEITA_LGPD: 'SIM',
      PASTA_CANDIDATO_NOME: pasta.getName(),
      PASTA_CANDIDATO_URL: pasta.getUrl(),
      OBSERVACOES: d.observacoes,
      TIPO_REGISTRO: teste ? 'TESTE' : (ativa ? 'SUBSTITUIU_ANTERIOR' : 'NOVA'),
      STATUS: 'ATIVA',
      // Preenchido pelo backend a partir da planilha; nunca pelo que a página mandar.
      SUBSTITUI_PROTOCOLO_ANTERIOR: ativa ? ativa.protocolo : ''
    };
    CAMPOS_ARQUIVO_TODOS.forEach(function (c) {
      var s = salvos[c];
      vals['ARQ_' + c.toUpperCase() + '_URL'] = s ? s.url : '';
      vals['NOME_ARQ_' + c.toUpperCase()] = s ? s.nome : '';
    });
    var linha = montarLinha_(ins.cabecalho, vals);

    // Marca a antiga ANTES de gravar a nova: se a gravação falhar, desfazemos e o candidato tenta de novo
    // (pior caso = nenhuma ativa por um instante; o contrário deixaria duas ATIVAS).
    if (ativa) {
      etapa = 'marcar_antiga';
      // Relê a linha pelo PROTOCOLO agora: a de antes dos uploads pode ter mudado de lugar. Não achou = falha fechada.
      var linhaAntiga = linhaDoProtocolo_(ins, ativa.protocolo, d.cpf);
      if (!linhaAntiga) throw new Error('linha da inscrição anterior não encontrada');
      ins.aba.getRange(linhaAntiga, ins.idx.STATUS + 1).setValue('SUBSTITUIDA');
      antigaMarcada = ativa.protocolo;
    }

    etapa = 'gravar_linha';
    garantirEspaco_(ins.aba, ins.cabecalho.length);
    ins.aba.appendRow(linha);
    SpreadsheetApp.flush();
    gravarMarca_(d.cpf, teste, protocolo, d.dataNascimento);

    return sucessoInscricao_(protocolo, agora, ativa, teste);
  } catch (erro) {
    registrarErro_(etapa, erro);
    // O appendRow pode ter gravado e DEPOIS dado erro (timeout do Sheets). Se a linha nova está lá (ou não dá
    // para saber), destruir pasta e reativar a antiga deixaria ATIVA apontando para lixo e duas ATIVAS.
    if (etapa === 'gravar_linha' && protocolo && linhaGravada_(ins, protocolo, d.cpf)) {
      gravarMarca_(d.cpf, teste, protocolo, d.dataNascimento);
      return sucessoInscricao_(protocolo, agora, ativa, teste);
    }
    // Não deixa documento órfão nem a inscrição antiga apagada à toa.
    if (antigaMarcada) {
      try {
        var linhaDesfazer = linhaDoProtocolo_(ins, antigaMarcada, d.cpf); // relida: a linha pode ter mudado de lugar
        if (linhaDesfazer) ins.aba.getRange(linhaDesfazer, ins.idx.STATUS + 1).setValue('ATIVA');
        else registrarErro_('desfazer_antiga_sem_linha', new Error('x'));
      } catch (e2) { registrarErro_('desfazer_antiga', e2); }
    }
    if (pasta) {
      try { pasta.setTrashed(true); } catch (e3) { registrarErro_('lixeira_pasta', e3); }
    }
    return recusa_('ERRO', MSG_ERRO_GENERICA);
  } finally {
    trava.releaseLock();
  }
}

function sucessoInscricao_(protocolo, agoraMs, ativa, teste) {
  return { ok: true, protocolo: protocolo, dataHora: dataHoraBR_(agoraMs), substituiuAnterior: !!ativa, teste: teste };
}

/**
 * A linha nova já está na planilha? Olha, e se não vê dá um instante (leitura atrasada) e olha de novo.
 * Se nem a leitura funciona, devolve true: na dúvida, NÃO destrói nada.
 */
function linhaGravada_(ins, protocolo, cpf) {
  try {
    if (linhaDoProtocolo_(ins, protocolo, cpf)) return true;
    SpreadsheetApp.flush();
    Utilities.sleep(1500);
    return linhaDoProtocolo_(ins, protocolo, cpf) > 0;
  } catch (e) {
    registrarErro_('conferir_gravacao', e);
    return true;
  }
}

/** Garante linhas livres já formatadas como TEXTO para o appendRow cair em célula de texto. */
function garantirEspaco_(aba, nColunas) {
  if (aba.getMaxRows() - aba.getLastRow() >= 20) return;
  var antes = aba.getMaxRows();
  aba.insertRowsAfter(antes, 200);
  aba.getRange(antes + 1, 1, 200, nColunas).setNumberFormat('@');
}

// ---------------------------------------------------------------------------------------------
// Preparação da planilha e menu
// ---------------------------------------------------------------------------------------------

/**
 * Documentos de candidatos: a pasta-mãe tem que ser restrita (sem link aberto). Cria já restrita; se já existe,
 * confere e corrige. Se o Drive recusar, NÃO derruba o preparar: avisa no resultado.
 */
function garantirPastaPrivada_(pasta, relato, recemCriada) {
  try {
    if (!recemCriada && pasta.getSharingAccess() === DriveApp.Access.PRIVATE) return;
    pasta.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    if (!recemCriada) relato.push('Pasta-mãe estava com compartilhamento por link: corrigida para restrita.');
  } catch (e) {
    registrarErro_('pasta_privada', e);
    relato.push('ATENÇÃO: não consegui deixar a pasta-mãe restrita. Abra a pasta no Drive > Compartilhar e deixe como "Restrito".');
  }
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('PSS')
    .addItem('Preparar planilha', 'prepararPlanilha')
    .addItem('Ver situação do prazo', 'verSituacaoDoPrazo')
    .addToUi();
}

function mostrarMensagem_(titulo, texto) {
  try {
    SpreadsheetApp.getUi().alert(titulo, texto, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    console.log(titulo + '\n' + texto); // rodando fora de uma planilha aberta (ex.: editor de script)
  }
}

function verSituacaoDoPrazo() {
  var agora = Date.now();
  var periodo = lerPeriodo_(SpreadsheetApp.getActiveSpreadsheet(), agora);
  var texto = descreverSituacao_(periodo, agora);
  mostrarMensagem_('Situação do prazo', texto);
  return texto;
}

/**
 * Idempotente e NUNCA apaga nada. Rodar duas vezes seguidas não muda nada na segunda.
 * Devolve a lista do que fez (e mostra na tela).
 */
function prepararPlanilha() {
  var relato = [];
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  if (ss.getSpreadsheetTimeZone() !== FUSO) {
    ss.setSpreadsheetTimeZone(FUSO);
    relato.push('Fuso da planilha ajustado para ' + FUSO + '.');
  }

  // Aba INSCRICOES
  var ins = ss.getSheetByName(NOME_ABA_INSCRICOES);
  if (!ins) {
    ins = ss.insertSheet(NOME_ABA_INSCRICOES);
    relato.push('Aba ' + NOME_ABA_INSCRICOES + ' criada.');
  }
  if (ins.getLastRow() === 0) {
    // Aba nova do Sheets nasce com 26 colunas; o cabeçalho tem mais que isso.
    if (ins.getMaxColumns() < COLUNAS_INSCRICOES.length) {
      ins.insertColumnsAfter(ins.getMaxColumns(), COLUNAS_INSCRICOES.length - ins.getMaxColumns());
    }
    ins.getRange(1, 1, 1, COLUNAS_INSCRICOES.length).setValues([COLUNAS_INSCRICOES]);
    ins.getRange(1, 1, 1, COLUNAS_INSCRICOES.length).setFontWeight('bold');
    ins.setFrozenRows(1);
    relato.push('Cabeçalho da aba ' + NOME_ABA_INSCRICOES + ' escrito.');
  } else {
    var existentes = lerCabecalho_(ins);
    var faltam = COLUNAS_OBRIGATORIAS.filter(function (c) { return existentes.indexOf(c) === -1; });
    if (faltam.length) relato.push('ATENÇÃO: a aba ' + NOME_ABA_INSCRICOES + ' já tem conteúdo e não tem as colunas: ' + faltam.join(', ') + '. Nada foi alterado ali.');
  }
  // Linhas ainda vazias em formato TEXTO: o CPF/RG/telefone não perdem o zero e "=..." não vira fórmula.
  // Só linhas vazias: nunca mexe no formato do que já foi gravado.
  var largura = Math.min(Math.max(ins.getLastColumn(), COLUNAS_INSCRICOES.length), ins.getMaxColumns());
  var primeiraVazia = ins.getLastRow() + 1;
  var vazias = ins.getMaxRows() - ins.getLastRow();
  if (vazias > 0) ins.getRange(primeiraVazia, 1, vazias, largura).setNumberFormat('@');

  // Aba CONFIG: só acrescenta as chaves que faltam; nunca mexe em valor que o dono mudou.
  var cfg = ss.getSheetByName(NOME_ABA_CONFIG);
  if (!cfg) {
    cfg = ss.insertSheet(NOME_ABA_CONFIG);
    relato.push('Aba ' + NOME_ABA_CONFIG + ' criada.');
  }
  if (cfg.getLastRow() === 0) {
    cfg.getRange(1, 1, 1, 3).setValues([['CHAVE', 'VALOR', 'O QUE É']]);
    cfg.getRange(1, 1, 1, 3).setFontWeight('bold');
    cfg.setFrozenRows(1);
  }
  var chaves = cfg.getLastRow() >= 1
    ? cfg.getRange(1, 1, cfg.getLastRow(), 1).getValues().map(function (l) { return String(l[0]).trim().toUpperCase(); })
    : [];
  var novas = CONFIG_PADRAO.filter(function (c) { return chaves.indexOf(c[0]) === -1; });
  if (novas.length) {
    var alvo = cfg.getRange(cfg.getLastRow() + 1, 1, novas.length, 3);
    // VALOR como texto: senão o Sheets lê "11/12/2026" conforme o idioma da planilha e pode trocar dia e mês.
    alvo.setNumberFormat('@');
    alvo.setValues(novas);
    relato.push('CONFIG: chaves acrescentadas: ' + novas.map(function (c) { return c[0]; }).join(', ') + '.');
  }

  // Pasta-mãe no Drive: o id mora na Script Property, nunca no código.
  var props = PropertiesService.getScriptProperties();
  var idPasta = props.getProperty(PROP_PASTA_MAE);
  if (!idPasta) {
    var pasta = DriveApp.createFolder('PSS Conselho Tutelar 2026 - Inscrições');
    props.setProperty(PROP_PASTA_MAE, pasta.getId());
    relato.push('Pasta-mãe criada no Drive (id guardado em ' + PROP_PASTA_MAE + ').');
    garantirPastaPrivada_(pasta, relato, true);
  } else {
    var existente = null;
    try {
      existente = DriveApp.getFolderById(idPasta);
    } catch (e) {
      relato.push('ATENÇÃO: ' + PROP_PASTA_MAE + ' aponta para uma pasta que não abre (apagada ou sem acesso). Nada foi recriado; confira com quem administra.');
    }
    if (existente) garantirPastaPrivada_(existente, relato, false);
  }

  if (!relato.length) relato.push('Tudo já estava pronto. Nada foi alterado.');
  mostrarMensagem_('Preparar planilha', relato.join('\n'));
  return relato;
}
