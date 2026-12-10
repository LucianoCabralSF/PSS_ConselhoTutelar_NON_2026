# PSS Conselho Tutelar 2026 — desenho e contrato (10/12/2026)

## Por quê

O site vai finalmente ao ar: inscrições de **11/12/2026 00h00** até **17/12/2026 23h59** (hora de
Manaus), com o prazo **editável na planilha**, sem republicar o site. A versão de abril tinha falhas
sérias (ver "O que a revisão achou").

## Caminhos considerados

1. **Prazo na aba CONFIG da planilha, lida pelo backend a cada pedido (escolhido).** Quem administra já
   usa planilha; mudar uma célula muda o site na hora. O backend é a única fonte da verdade do prazo.
2. Tela de administração com senha — mais código e mais uma senha para guardar; não compensa.
3. Data escrita no código (como era) — exige republicar e já ficou errada uma vez.

Decisão do dono (10/12): **planilha NOVA**, não a de abril.

## Peças

- `index.html` — página estática na Vercel (sem build). Conversa só com o backend.
- `apps-script/Codigo.js` — Web App do Google Apps Script, **ligado à planilha nova** (container-bound).
- Planilha: aba `INSCRICOES` (uma linha por inscrição) e aba `CONFIG` (o prazo).
- Drive: uma pasta-mãe criada pelo `prepararPlanilha()`; uma subpasta por inscrição.

## Aba CONFIG (colunas: CHAVE | VALOR | O QUE É)

| CHAVE | Valor inicial | Observação |
|---|---|---|
| `INSCRICOES_INICIO` | `11/12/2026 00:00` | data e hora |
| `INSCRICOES_FIM` | `17/12/2026 23:59` | só data = vale até 23:59:59 daquele dia |
| `ENTREGA_DOCUMENTOS_ATE` | `17/12/2026` | prazo da entrega física; aparece na página e no comprovante |
| `MODO_TESTE` | `NAO` | `SIM` = ignora o prazo e marca a linha como `TESTE`. Só quem edita a planilha liga. |

A célula pode vir como **Data** (o Sheets converte sozinho) ou como **texto** `dd/MM/aaaa` /
`dd/MM/aaaa HH:mm`. Fuso sempre `America/Manaus` (-04:00). **Valor ilegível ou ausente = inscrições
FECHADAS** (falha fechada) e `configErro` preenchido no status.

## Contrato da API

Web App `/exec`. Toda resposta é JSON `{ ok: boolean, ... }` com HTTP 200.
POST vai com `Content-Type: text/plain;charset=utf-8` e corpo JSON (evita preflight de CORS).
**Não existe mais `modo_teste` em URL nem `modoTeste` no corpo** — o backend ignora os dois.

### GET `/exec` (ou `?action=status`)

```json
{
  "ok": true,
  "agora": "2026-12-11T08:30:00-04:00",
  "periodo": {
    "inicio": "2026-12-11T00:00:00-04:00",
    "fim": "2026-12-17T23:59:59-04:00",
    "entregaDocumentosAte": "2026-12-17",
    "situacao": "antes | aberto | encerrado | indisponivel",
    "aberto": true,
    "modoTeste": false
  },
  "limites": {
    "maxArquivoBytes": 5242880,
    "maxTotalBytes": 20971520,
    "tiposAceitos": ["application/pdf", "image/jpeg", "image/png"]
  },
  "configErro": ""
}
```

`situacao: "indisponivel"` quando a CONFIG está ilegível (aí `inicio`/`fim` vêm `""`). Com
`MODO_TESTE = SIM`: `aberto: true`, `modoTeste: true`.

### POST `{ "acao": "verificarCpf", "cpf": "00000000000" }`

Resposta: `{ "ok": true, "existe": true|false }`. **Nada além disso** — nenhum nome, e-mail, telefone,
protocolo ou link. Fora do período: `{ ok:false, codigo:"FORA_DO_PERIODO", mensagem }`.

### POST `{ "acao": "inscrever", ... }`

Campos (texto, salvo indicação):
`nomeCompleto, cpf (11 dígitos), rg, dataNascimento (aaaa-MM-dd), estadoCivil, email, redeSocial,
telefone (10–11 dígitos), endereco, bairro, escolaridade, participouProcessoAnterior (bool),
classificacaoAnterior (opcional), situacaoSuplenciaAnterior, observacoes (opcional),
documentDeliveryOption ("upload" | "physical"), declaraDisponibilidade, declaraNovaManifestacao,
declaraCienciaEdital, aceitaLgpd (bool, os quatro obrigatoriamente true),
confirmarSubstituicao (bool), arquivos: [{ fieldName, fileName, mimeType, base64 }]`.

`fieldName` ∈ `selfie, rg, cpf, comprovante_residencia, certificado_escolaridade, certidoes_negativas`.
`upload` exige os seis; `physical` exige só `selfie` (os demais são ignorados). `selfie` só JPG/PNG.
A idade é **calculada pelo backend** a partir de `dataNascimento` (o que a página mandar é ignorado).

Sucesso:
```json
{ "ok": true, "protocolo": "PSS-CT-2026-20261211083000-1234",
  "dataHora": "11/12/2026 08:30:00", "substituiuAnterior": false, "teste": false }
```
Não devolve link de pasta nem de arquivo.

Recusa: `{ "ok": false, "codigo": "...", "mensagem": "texto em português para o candidato" }`

| `codigo` | Quando |
|---|---|
| `FORA_DO_PERIODO` | antes, depois, ou CONFIG ilegível |
| `VALIDACAO` | campo faltando/ inválido, CPF com dígito errado, arquivo de tipo/tamanho errado (pode trazer `campo`) |
| `JA_EXISTE` | há inscrição ATIVA para o CPF e `confirmarSubstituicao` não é `true` |
| `NASCIMENTO_NAO_CONFERE` | substituição pedida, mas `dataNascimento` difere da inscrição ativa |
| `OCUPADO` | não conseguiu a trava em 20 s — "tente de novo em um minuto" |
| `ERRO` | qualquer outra falha (mensagem genérica; o detalhe vai para o log, não para o candidato) |

Substituição aceita: a linha antiga vira `SUBSTITUIDA`, a nova nasce `ATIVA` com
`SUBSTITUI_PROTOCOLO_ANTERIOR` preenchido **pelo backend** (nunca pelo que a página mandar).

## O que a revisão achou (e a correção)

1. `?modo_teste=1` furava o prazo → removido; teste só pela célula `MODO_TESTE`.
2. Consulta de CPF devolvia nome, e-mail, telefone e link da pasta de terceiros; substituir não exigia
   prova → só `existe`; substituir exige a data de nascimento da inscrição anterior.
3. Seis arquivos de até 10 MB num POST só → a página reduz as imagens (lado maior 1600 px, JPEG);
   limite de 5 MB por arquivo e 20 MB no total, conferido nos dois lados.
4. `setupPSS2026()` fazia `sheet.clear()` → `prepararPlanilha()` é idempotente e nunca apaga.
5. Datas escritas à mão em dois lugares e CONFIG decorativa → CONFIG é a fonte, a página pergunta.
6. Texto começando com `= + - @` virava fórmula na planilha → neutralizado antes de gravar.
7. Nome vindo do servidor ia para `innerHTML` → só `textContent`.
8. CPF conferido só pelo tamanho → dígitos verificadores, nos dois lados.
9. Tipo de arquivo confiado ao navegador → o backend confere os primeiros bytes (PDF/JPG/PNG).
10. Rascunho guardava documentos no navegador (computador compartilhado) → rascunho só de texto,
    vence em 24 h, e nunca guarda arquivo.

## Fora do escopo (anotado, com gatilho)

- E-mail de confirmação ao candidato — se a Secretaria pedir.
- Limite de envios por visitante / captcha — se aparecer inscrição-lixo na planilha.
- Tela de administração — a planilha cumpre o papel.
