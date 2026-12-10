// Ajuda dos testes: carrega o Codigo.js DE VERDADE num vm com os globais do Apps Script falsos.
// Nenhuma lógica do backend é copiada para cá; só o "Google de mentira" (planilha, Drive, cache, trava).
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const FONTE = fs.readFileSync(path.join(aqui, '..', 'Codigo.js'), 'utf8');

// ---------- Planilha falsa em memória ----------
// Objetos que saem do vm são de outro 'mundo' (outro Array/Object): para comparar, passe por aqui.
export const plano = (x) => JSON.parse(JSON.stringify(x));

function copiaProfunda(g) { return g.map((l) => l.slice()); }

// Imita o que o Sheets faz quando a célula NÃO é texto: número vira número, "aaaa-mm-dd" vira data, "=" vira fórmula.
function coagir(valor, formato) {
  if (typeof valor !== 'string' || formato === '@') return valor;
  if (valor.startsWith("'")) return valor.slice(1);
  if (valor.startsWith('=')) return { formula: valor };
  if (/^\d+$/.test(valor)) return Number(valor);
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return new Date(valor + 'T00:00:00-04:00');
  return valor;
}

export class PlanilhaFalsa {
  constructor(nome, { linhas = 1000, colunas = 26 } = {}) {
    this.nome = nome;
    this.grade = [];
    this.formatos = {};
    this.maxLinhas = linhas;
    this.maxColunas = colunas;
    this.atraso = false; // true = leituras não enxergam a gravação mais recente (o que foi medido no Sheets)
    this.visivel = null;
    this.congeladas = 0;
    this.falhaAoGravar = false;
    this.falhaAppend = false; // falha só no appendRow (a gravação da linha nova)
    this.falhaAppendDepois = false; // appendRow GRAVA e depois lança erro (timeout do Sheets)
    this.falhaLeitura = false; // getValues lança erro
    this.aoGravar = null; // gancho de teste: roda logo antes do appendRow (para mexer na aba no meio do envio)
    this.contagemFormatoTexto = 0;
  }
  refrescar() { this.visivel = copiaProfunda(this.grade); }
  _fonte() { return this.atraso && this.visivel ? this.visivel : this.grade; }
  _ultimaLinha(grade) {
    for (let i = grade.length - 1; i >= 0; i--) if (grade[i] && grade[i].some((c) => c !== '' && c !== undefined)) return i + 1;
    return 0;
  }
  getName() { return this.nome; }
  getLastRow() { return this._ultimaLinha(this._fonte()); }
  getLastColumn() {
    let m = 0;
    for (const l of this._fonte()) for (let c = 0; c < l.length; c++) if (l[c] !== '' && l[c] !== undefined) m = Math.max(m, c + 1);
    return m;
  }
  getMaxRows() { return this.maxLinhas; }
  getMaxColumns() { return this.maxColunas; }
  insertRowsAfter(_pos, n) { this.maxLinhas += n; }
  insertColumnsAfter(_pos, n) { this.maxColunas += n; }
  setFrozenRows(n) { this.congeladas = n; }
  getRange(r, c, nr = 1, nc = 1) {
    if (c + nc - 1 > this.maxColunas || r + nr - 1 > this.maxLinhas) throw new Error('intervalo fora da grade');
    const self = this;
    return {
      getValues() {
        if (self.falhaLeitura) throw new Error('falha simulada na leitura');
        const g = self._fonte();
        const out = [];
        for (let i = 0; i < nr; i++) {
          const linha = [];
          for (let j = 0; j < nc; j++) {
            const v = (g[r - 1 + i] || [])[c - 1 + j];
            linha.push(v === undefined ? '' : v);
          }
          out.push(linha);
        }
        return out;
      },
      setValues(vals) {
        if (self.falhaAoGravar) throw new Error('falha simulada ao gravar');
        vals.forEach((l, i) => l.forEach((v, j) => self._gravar(r + i, c + j, v)));
      },
      setValue(v) { if (self.falhaAoGravar) throw new Error('falha simulada ao gravar'); self._gravar(r, c, v); },
      setNumberFormat(f) {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) self.formatos[`${r + i},${c + j}`] = f;
        self.contagemFormatoTexto++;
      },
      setFontWeight() { return this; }
    };
  }
  _gravar(r, c, v) {
    while (this.grade.length < r) this.grade.push([]);
    const linha = this.grade[r - 1];
    while (linha.length < c) linha.push('');
    linha[c - 1] = coagir(v, this.formatos[`${r},${c}`]);
  }
  appendRow(valores) {
    if (this.aoGravar) this.aoGravar();
    if (this.falhaAppend) throw new Error('falha simulada no appendRow');
    if (this.falhaAoGravar) throw new Error('falha simulada ao gravar');
    const r = this._ultimaLinha(this.grade) + 1;
    if (r > this.maxLinhas) this.maxLinhas = r;
    valores.forEach((v, j) => this._gravar(r, j + 1, v));
    if (this.falhaAppendDepois) throw new Error('timeout simulado depois de gravar');
  }
  // Auxiliar de teste: linhas de dados como objetos {COLUNA: valor}
  linhasComoObjetos() {
    const cab = this.grade[0] || [];
    return this.grade.slice(1).filter((l) => l.some((c) => c !== '' && c !== undefined)).map((l) => {
      const o = {};
      cab.forEach((nome, i) => { o[nome] = l[i] === undefined ? '' : l[i]; });
      return o;
    });
  }
}

class PlanilhaTodaFalsa {
  constructor() { this.abas = new Map(); this.fuso = 'Etc/GMT'; }
  getSheetByName(n) { return this.abas.get(n) || null; }
  insertSheet(n) { const s = new PlanilhaFalsa(n); this.abas.set(n, s); return s; }
  getSpreadsheetTimeZone() { return this.fuso; }
  setSpreadsheetTimeZone(z) { this.fuso = z; }
}

// ---------- Ambiente completo ----------
export function criarAmbiente({ agora = '2026-12-12T10:00:00-04:00', semCache = false, travaOcupada = false } = {}) {
  const logErros = [];
  const logGeral = [];
  const ss = new PlanilhaTodaFalsa();
  const pastas = [];
  const alertas = [];
  const props = new Map();
  const cache = new Map();
  const ttls = new Map();
  const estado = { agora: new Date(agora).getTime(), dormiu: 0, aoDormir: null, travaLiberada: 0, travaPedida: 0, menu: null, uiDisponivel: true };

  const RealDate = Date;
  function DataFalsa(...a) { return a.length ? new RealDate(...a) : new RealDate(estado.agora); }
  DataFalsa.now = () => estado.agora;
  DataFalsa.UTC = RealDate.UTC;
  DataFalsa.parse = RealDate.parse;
  DataFalsa.prototype = RealDate.prototype;

  function criarPasta(nome) {
    const p = { nome, arquivos: [], lixeira: false, id: 'pasta-' + (pastas.length + 1) };
    p.getName = () => p.nome;
    p.getUrl = () => 'https://drive.example/' + p.id;
    p.getId = () => p.id;
    p.setTrashed = (v) => { p.lixeira = v; };
    p.acesso = 'ANYONE_WITH_LINK'; // o Drive cria "restrito" na prática; aqui começa aberto para o teste provar que o código fecha
    p.chamadasSharing = 0;
    p.getSharingAccess = () => p.acesso;
    p.setSharing = (acesso) => {
      if (estado.falharSharing) throw new Error('falha simulada no setSharing');
      p.chamadasSharing++;
      p.acesso = acesso;
    };
    p.createFolder = (n) => { const f = criarPasta(n); f.pai = p; return f; };
    p.createFile = (blob) => {
      if (estado.aoCriarArquivo) { const f = estado.aoCriarArquivo; estado.aoCriarArquivo = null; f(); } // gancho: roda 1 vez
      if (estado.falharArquivoApos !== undefined && p.arquivos.length >= estado.falharArquivoApos) {
        throw new Error(estado.mensagemFalha || 'falha simulada no Drive');
      }
      const a = { nome: blob.nome, mime: blob.mime, bytes: blob.bytes, getUrl: () => `https://drive.example/${p.id}/${blob.nome}` };
      p.arquivos.push(a);
      return a;
    };
    pastas.push(p);
    return p;
  }

  const ctx = {
    console: { error: (...a) => logErros.push(a.join(' ')), log: (...a) => logGeral.push(a.join(' ')) },
    Date: DataFalsa,
    Utilities: {
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')).map((b) => (b > 127 ? b - 256 : b)), // com sinal, como o Google
      newBlob: (bytes, mime, nome) => ({ bytes, mime, nome }),
      sleep: () => { estado.dormiu++; if (estado.aoDormir) estado.aoDormir(); },
      getUuid: () => 'uuid'
    },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: (t) => ({ conteudo: t, setMimeType() { return this; }, getContent() { return t; } })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() { estado.travaPedida++; if (travaOcupada) throw new Error('Lock timeout'); },
        releaseLock() { estado.travaLiberada++; }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (semCache ? null : (cache.has(k) ? cache.get(k) : null)),
        put: (k, v, ttl) => { if (!semCache) { cache.set(k, v); ttls.set(k, ttl); } },
        remove: (k) => cache.delete(k)
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: (k) => (props.has(k) ? props.get(k) : null), setProperty: (k, v) => props.set(k, v) })
    },
    DriveApp: {
      Access: { PRIVATE: 'PRIVATE', ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
      Permission: { NONE: 'NONE', VIEW: 'VIEW' },
      createFolder: (n) => criarPasta(n),
      getFolderById: (id) => {
        const p = pastas.find((x) => x.id === id);
        if (!p) throw new Error('pasta não encontrada');
        return p;
      }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush: () => {},
      getUi: () => {
        if (!estado.uiDisponivel) throw new Error('sem UI');
        const ui = {
          ButtonSet: { OK: 'OK' },
          alert: (t, m) => alertas.push({ titulo: t, texto: m }),
          createMenu: (nome) => {
            const menu = { nome, itens: [], addItem(r, f) { menu.itens.push([r, f]); return menu; }, addToUi() { estado.menu = menu; return menu; } };
            return menu;
          }
        };
        return ui;
      }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(FONTE, ctx, { filename: 'Codigo.js' });

  const ambiente = {
    ctx, ss, pastas, alertas, props, cache, ttls, estado, logErros, logGeral,
    avaliar: (codigo) => vm.runInContext(codigo, ctx),
    // Prepara planilha do jeito que o dono faria (menu PSS > Preparar planilha).
    preparar: () => ctx.prepararPlanilha(),
    inscricoes: () => ss.getSheetByName('INSCRICOES'),
    config: () => ss.getSheetByName('CONFIG'),
    definirConfig(chave, valor) {
      const aba = ss.getSheetByName('CONFIG');
      const linhas = aba.grade;
      for (let i = 0; i < linhas.length; i++) {
        if (String(linhas[i][0]).trim() === chave) { linhas[i][1] = valor; return; }
      }
      throw new Error('chave não existe: ' + chave);
    },
    get(parametros = {}) { return JSON.parse(ctx.doGet({ parameter: parametros }).getContent()); },
    post(corpo) {
      const texto = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
      return JSON.parse(ctx.doPost({ postData: { contents: texto, type: 'text/plain' } }).getContent());
    },
    // Ambiente pronto para receber inscrições (planilha preparada, dentro do prazo).
    definirAgora(iso) { estado.agora = new RealDate(iso).getTime(); }
  };
  return ambiente;
}

// ---------- Fixtures: SÓ gente e documento inventados ----------
export function cpfComDigitos(base9) {
  const calc = (d, n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    return ((s * 10) % 11) % 10;
  };
  const d = base9.split('').map(Number);
  d.push(calc(d, 9));
  d.push(calc(d, 10));
  return d.join('');
}
export const CPF_A = '52998224725'; // CPF de exemplo clássico, fictício
export const CPF_B = '11144477735'; // idem
export const CPF_ZERO = cpfComDigitos('012345678'); // começa com zero: some se virar número

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
export const PDF_B64 = b64(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 0x20)]));
export const JPG_B64 = b64([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
export const PNG_B64 = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);

export function arquivosCompletos() {
  return [
    { fieldName: 'selfie', fileName: 'minha selfie.jpg', mimeType: 'image/jpeg', base64: JPG_B64 },
    { fieldName: 'rg', fileName: 'RG frente e verso.pdf', mimeType: 'application/pdf', base64: PDF_B64 },
    { fieldName: 'cpf', fileName: 'cpf.png', mimeType: 'image/png', base64: PNG_B64 },
    { fieldName: 'comprovante_residencia', fileName: 'conta de luz.pdf', mimeType: 'application/pdf', base64: PDF_B64 },
    { fieldName: 'certificado_escolaridade', fileName: 'certificado.pdf', mimeType: 'application/pdf', base64: PDF_B64 },
    { fieldName: 'certidoes_negativas', fileName: 'certidões.pdf', mimeType: 'application/pdf', base64: PDF_B64 }
  ];
}

export function corpoValido(sobrescrever = {}) {
  return {
    acao: 'inscrever',
    nomeCompleto: 'Maria Exemplo da Silva',
    cpf: CPF_A,
    rg: '1234567-8 SSP/AM',
    dataNascimento: '1990-05-20',
    estadoCivil: 'Solteira',
    email: 'maria.exemplo@example.com',
    redeSocial: 'https://instagram.com/maria.exemplo',
    telefone: '(92) 99999-0000',
    endereco: 'Rua Inventada, 100',
    bairro: 'Centro',
    escolaridade: 'Ensino Superior Completo',
    participouProcessoAnterior: false,
    classificacaoAnterior: '',
    situacaoSuplenciaAnterior: 'Nunca foi suplente',
    observacoes: '',
    documentDeliveryOption: 'upload',
    declaraDisponibilidade: true,
    declaraNovaManifestacao: true,
    declaraCienciaEdital: true,
    aceitaLgpd: true,
    confirmarSubstituicao: false,
    arquivos: arquivosCompletos(),
    ...sobrescrever
  };
}

// Planilha preparada e dentro do prazo (12/12/2026, 10h de Manaus).
export function ambientePronto(opcoes = {}) {
  const amb = criarAmbiente(opcoes);
  amb.preparar();
  return amb;
}
