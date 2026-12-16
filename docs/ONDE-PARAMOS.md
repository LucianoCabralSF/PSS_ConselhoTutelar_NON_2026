# Onde paramos — PSS Conselho Tutelar 2026

> Para continuar de outra máquina. Este repositório é PÚBLICO: aqui não entra endereço de planilha,
> id de script, e-mail nem dado de candidato. O que é privado está descrito pelo NOME e pelo lugar
> onde se acha.

## Estado em 15/12/2026, 09h49 de Manaus (medido)

- **Inscrições ABERTAS.** O backend respondeu `situacao: "aberto"`, de 11/12 00h00 até 17/12 23h59,
  entrega de documentos até 17/12, modo de teste desligado, sem erro de configuração.
- **Site no ar:** `https://pss-conselho-tutelar-non-2026.vercel.app` — a `main` deste repositório é a
  produção (a Vercel publica sozinha a cada envio para a `main`).
- **Backend:** Apps Script ligado à planilha, publicado na versão 2. O endereço `/exec` está no
  `API_URL` do `index.html`.
- **Testes do backend:** `node --test apps-script/testes/*.test.mjs` — 97 testes em 6 arquivos
  (medido em 10/12).

## ✅ Teste de ponta a ponta — 15/12/2026, 09h51 de Manaus

Feito pela página no ar, com pessoa inventada e o prazo aberto (por isso a linha NÃO sai marcada
como teste):

- Nome **"Teste Do Sistema Apagar"**, protocolo **`PSS-CT-2026-20261215095145-2188`**, CPF fictício
  de exemplo, 6 arquivos de teste (selfie + 5 documentos), observação começando com `=`.
- A página recusou primeiro a rede social sem link de perfil (a validação funciona) e, corrigida,
  mostrou "Inscrição enviada com sucesso" com o protocolo.
- Conferência por fora: antes do envio o backend dizia que esse CPF não existia; depois, que existe;
  um CPF de controle continuou "não existe".

⚠️ **O que NÃO foi medido** (precisa de alguém com acesso à planilha):

- A linha na aba `INSCRICOES` e a pasta no Drive não foram vistas com os olhos. Confira nessa linha:
  CPF com os 11 dígitos, nascimento `1990-03-15`, e a observação aparecendo como texto (sem virar
  fórmula).
- O botão "Baixar comprovante" não foi clicado na produção.
- Nenhum celular real foi testado (só a tela estreita no computador).

🗑️ **Para apagar, só depois de tudo confirmado (decisão do dono em 10/12):** a linha desse protocolo
na aba `INSCRICOES` e a pasta dele no Drive. Apague a linha com o botão direito → "Excluir linha"
num momento sem envio em andamento; não ordene a planilha.

## Onde as coisas moram

| O quê | Onde |
|---|---|
| Página | `index.html` (um arquivo só) |
| Backend e testes | `apps-script/` (`Codigo.js`, `appsscript.json`, `testes/`) |
| Desenho e contrato da API | `docs/DESENHO-E-CONTRATO.md` |
| Planilha das inscrições | Google Drive da conta do Instituto Lótus (a do Gmail), arquivo **"PSS Conselho Tutelar 2026 - Inscricoes"** |
| Prazo | aba `CONFIG` da planilha: `INSCRICOES_INICIO`, `INSCRICOES_FIM`, `ENTREGA_DOCUMENTOS_ATE`, `MODO_TESTE`. Mudou a célula, mudou o site |
| Documentos enviados | pasta do Drive criada pelo menu PSS → Preparar planilha (uma subpasta por inscrição) |
| Script | dentro da planilha: Extensões → Apps Script |
| Vercel | projeto `pss-conselho-tutelar-non-2026` |

## Para continuar em outra máquina

1. `git clone https://github.com/LucianoCabralSF/PSS_ConselhoTutelar_NON_2026.git`
2. **Só para mexer na página:** edite, envie para a `main` e a Vercel publica.
3. **Só se for mexer no backend** (precisa de Node e do `clasp`):
   - `clasp login` com a conta do Instituto Lótus (a do Gmail, dona da planilha);
   - o arquivo `apps-script/.clasp.json` fica fora do Git de propósito. Recrie-o com o id do script:
     na planilha, Extensões → Apps Script → Configurações do projeto → "ID do script".
     Conteúdo: `{"scriptId":"<o id>","rootDir":"."}`;
   - republicar em 4 passos: `clasp push --force`; `clasp update-deployment <id do /exec> -d "descrição"`
     — **sempre o MESMO id** (o trecho `AKfyc…` do `API_URL`), senão o endereço muda e a página fica
     apontando para o velho; `clasp pull` numa pasta à parte e comparar com o local; chamar a URL
     `/exec` e ler o status.

## Cuidados enquanto as inscrições estão abertas

- Na aba `INSCRICOES`, use FILTRO. Não ordene, não apague e não insira linha.
- Não deixe `MODO_TESTE = SIM`: as inscrições reais nasceriam marcadas como teste.
- A pasta-mãe dos documentos no Drive deve estar como "Restrito".
- Para mudar o prazo, altere só as células da aba `CONFIG`; não precisa publicar nada.

## Anotado para depois (só se pedir)

E-mail de confirmação ao candidato; captcha ou limite por visitante; reduzir a logo (242 KB);
cabeçalho CSP na Vercel; teste em celular real.

## Restos de abril

Na máquina original, ao lado desta pasta, ficaram um `index.html` e um `Código.gs` de abril (versão
antiga, fora do Git). O backend antigo recusa acesso e a planilha de abril não foi localizada. Nada
disso é usado.
