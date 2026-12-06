# A Nacional — clone local

Clone funcional de <https://anacional.net/>. O frontend (Next.js, Pages Router)
está espelhado em `public/`; o backend continua sendo o do site original
(`blp.cfsismal.com`), acessado da mesma forma que o original acessa.

```bash
./run.sh            # http://127.0.0.1:8765
```

Precisa de Python 3.11+ e Playwright:

```bash
pip3 install playwright
python3 -m playwright install chromium
```

---

## Como funciona

O site original é um app Next.js (Pages Router) que fala com o backend por
uma rewrite do próprio Next:

```
/api/gateway/...   ->   https://blp.cfsismal.com/gateway/...
```

É por isso que o bundle do cliente usa `baseURL: "/api"`. O clone reproduz
essa rewrite em `server.py`:

| rota local | destino |
|---|---|
| `/api/*` | `https://anacional.net/api/*` (via bridge) → `blp.cfsismal.com` |
| `/*` | página capturada em `public/<rota>/index.html` |
| `/_next/*` | `public/mirror/anacional.net/_next/*` |
| `/assets/*` | `public/assets/*` |
| `/mirror/<host>/*` | `public/mirror/<host>/*` |

### Por que o proxy roda dentro de um navegador

`blp.cfsismal.com` está atrás do Cloudflare com proteção de bot: qualquer
cliente HTTP simples (curl, urllib, node fetch) recebe o desafio *"Just a
moment..."* e um **403**. Só um Chromium real passa.

Por isso o `server.py` sobe um Chromium headless que fica na origem
`https://anacional.net` e é ele que executa as requisições de `/api/*`.
A sessão do usuário vive nesse navegador do servidor — o mesmo cookie vale
para o site original.

O bridge precisa rodar a **página real do app** (e não um documento em
branco), porque é o JavaScript do app que grava os cookies de ponto/terminal
(`w8n4`, `j5h1`, `p3y2`, `t92m`). Sem eles o backend responde
`422 POINT_DATA_MISSING` e desloga o usuário.

### Sessão

O login é o do site original: o formulário posta em `/api/gateway/auth/access`
e o backend devolve o JWT + cookies. Não há credencial no clone — a senha do
usuário nunca é guardada localmente. Depois do login o servidor recarrega a
página do app no bridge para que os cookies de ponto sejam gravados de novo.

Como a sessão fica no Chromium do servidor, reiniciar o servidor encerra a
sessão: é só logar de novo.

---

## O que foi capturado

- **43 rotas** do app, em duas versões cada:
  - `public/<rota>/index.html` —.visitante anônimo
  - `public/<rota>/index.auth.html` —visitante logado
  O servidor escolhe a versão certa conforme o estado da sessão.
- **311 chunks** JS/CSS, todos os `_next/data/<buildId>/*.json` do Pages Router
  e todos os assets da pasta `/assets` do site.
- Rotas dinâmicas (`/cassino/jogo/<slug>`, `/cassino/categorias/<slug>`)
  caem para o capture da rota-pai mais próxima.

## Verificação feita

Roteira comparando o clone com o site original, no mesmo navegador:

| rota | clone | original |
|---|---|---|
| `/` | OK | OK |
| `/apostas` | OK | OK |
| `/deposito` | OK | OK |
| `/extrato` | OK | OK |
| `/cassino` | OK | OK |
| `/perfil` + sub-rotas | OK | OK |
| `/resultados` | OK | OK |
| `/loterias/*` | OK | OK |
| `/pesquisa` | OK | OK |
| `/esportes` `/prev-market` `/saque` `/bingo` `/relatorios` `/recarga` `/cotacoes` | OK | OK |
| `/amigos` `/livro-dos-sonhos` `/baixar-aplicativo` | OK | OK |

Login feito pelo formulário real do clone: entra, mostra *Olá, Henrique*,
saldo, carteira, extrato com saldo, PIX cadastrado, lista de apostas, cassino
com jogos, resultados do dia.

### QR code do PIX

Funciona igual ao original. O QR é gerado no cliente (react-qr-code está no
bundle) a partir do payload PIX que o backend devolve — não há dependência de
servidor. O fluxo completo foi testado: valor → bônus → *Escaneie o QR code
PIX* → QR + código copia-e-cola + timer de expiração. Ver
`docs/screenshots/clone_deposito_qr.png`.

### Painel administrativo

Disponível em `/admin`. Login master validado no Supabase (tabela
`mp_admins`, sessão em `mp_admin_sessions`, auditoria em `mp_admin_audit`).
O painel cobre visão geral do caixa, usuários (com ajuste de saldo), depósitos
(confirmar/cancelar), saques (pagar/recusar com estorno), apostas e transações.
A confirmação pública de depósito foi fechada: sem sessão de admin retorna 403.

### Logo da marca

Para trocar a logo em todas as páginas, salve o arquivo em
`public/assets/brand/logo.png`. A substituição é automática (logo, ícone,
favicon e apple-touch-icon) e só acontece quando o arquivo existe.

---

## Diferenças conhecidas (todas iguais às do site original)

1. **Detector de DevTools.** O app original instala um detector que, com o
   DevTools aberto, dispara um alerta e joga o usuário para a home. O clone
   mantém esse comportamento. Para trabalhar no clone sem isso:

   ```bash
   CLONE_DISABLE_DEVTOOL=1 ./run.sh
   ```

2. **`custom.js` e `twitter-icon-120x120`.** O CDN `image.boxnary.com`
   responde `403 AccessDenied` para esses dois arquivos — está quebrado no
   site original também (o `_MIRROR-REPORT.txt` do VibeCloner registra as
   mesmas duas falhas). Afeta só tracking, não o funcionamento.

3. **Fontes de terceiro** (`bt-app-static-themes.sptpub.com`) e analytics
   (Google Tag Manager, Clarity, Meta Pixel) seguem carregando da rede.
   Quando não há internet, o app funciona, mas esses blocos ficam vazios.

4. **Os dados vêm do backend ao vivo**, então o clone mostra números de hoje.
   O HTML capturado tem o payload do momento da captura; o cliente atualiza
   o que for mudando.

---

## Ferramentas

```bash
python3 capture.py https://anacional.net 04680968508   # recaptura as rotas
python3 fill_gaps.py                                  # busca assets faltando
python3 check_assets.py                               # checa referências quebradas
```

`capture.py` usa as mesmas credenciais do clone (via `CLONE_PASSWORD`) só para
capturar a versão logada das páginas. `check_assets.py` deve sair com
`missing targets: 0` (as rotas dinâmicas que sobram são resolvidas pelo
fallback de rota-pai).

## Deploy na Vercel

O projeto foi adaptado para rodar na Vercel com Edge CDN + Serverless Functions em Node.js (sem dependências externas):

- `package.json` + `scripts/build-vercel.mjs`: gera `.vercel_public/` (assets estáticos, `_next/static`, `mirror/` e `manifest.json` servidos direto pela CDN da Vercel) e `.vercel_server_data/` (HTMLs anônimos/autenticados e `_next/data/*.json` servidos por função serverless, preservando troca de sessão e fallback de rotas dinâmicas).
- `vercel.json`: configura build, rewrites (`/api/*`, `/_health`, `/_next/data/*`, `/*`) e cache headers.
- `api/page.mjs`: serve as páginas capturadas (`index.html` vs `index.auth.html`), `_next/data/*.json` (`.json` vs `.auth.json`), fallback de rotas dinâmicas e `/_health`.
- `api/proxy.mjs` + `lib/supabase-backend.mjs`: backend completo em Node.js integrado ao Supabase (`mp_*` tables + RPCs `SECURITY DEFINER`), cobrindo cadastro, login, sessão, carteira, depósito PIX, saques, apostas, cancelamento de pule, preferências, notificações e catálogos. Se `CLONE_BRIDGE_URL` ou `CLONE_UPSTREAM_URL` forem definidos, encaminha `/api/*` para eles.

### Variáveis de ambiente na Vercel

| Variável | Descrição |
|---|---|
| `SUPABASE_URL` | URL do projeto Supabase (padrão já configurado para o projeto `supabase-intelektus`). |
| `SUPABASE_ANON_KEY` | Chave pública `anon` do Supabase (as operações passam por RPCs `SECURITY DEFINER` e todas as tabelas `mp_*` têm RLS habilitado). |
| `SUPABASE_SERVICE_ROLE_KEY` | *(Opcional)* Chave service_role caso deseje usar acesso administrativo direto. |
| `CLONE_BRIDGE_URL` | *(Opcional)* Só use se quiser encaminhar `/api/*` para um `server.py` externo em vez de usar o backend no Supabase. |
| `CLONE_BRIDGE_SECRET` | *(Opcional)* Segredo enviado no header `X-Bridge-Secret` quando usar `CLONE_BRIDGE_URL`. |
| `CLONE_DISABLE_DEVTOOL` | Defina `1` para desativar o detector de DevTools no build da Vercel e nos assets estáticos. |

### Pagamentos PIX com Efí

Com as variáveis `EFI_*` configuradas, o depósito deixa de ser simulado e passa a ser uma cobrança Pix real da Efí:

1. `/api/gateway/wallet/deposit` cria a cobrança (`POST /v2/cob`), insere o depósito pendente e grava o `txid` da Efí (`mp_deposits.provider_txid`).
2. A Efí chama o webhook `POST /api/webhooks/efi?hmac=<segredo>` quando o Pix é pago. O handler **relê a cobrança na API da Efí** (`GET /v2/cob/:txid`) antes de creditar; o corpo do callback nunca é confiado sozinho.
3. O depósito é creditado de forma idempotente (`mp_rpc_confirm_deposit_by_txid`) e o repasse automático é enviado para `EFI_PAYOUT_KEY` (`PUT /v3/gn/pix/:idEnvio`), retendo `EFI_FEE_PERCENT` (padrão 2%) e registrando `payout_status`/`payout_ref`/`payout_error` no depósito.

Sem essas variáveis o fluxo antigo (PIX de demonstração + confirmação manual do admin) continua funcionando.

| Variável | Descrição |
|---|---|
| `EFI_ENV` | `homolog` (padrão) ou `production`. |
| `EFI_CLIENT_ID` / `EFI_CLIENT_SECRET` | Credenciais da aplicação criada na conta Efí. |
| `EFI_CERT_P12_BASE64` / `EFI_CERT_PASSPHRASE` | Certificado `.p12` em base64 (obrigatório em toda requisição, por mTLS). |
| `EFI_CERT_PEM` / `EFI_KEY_PEM` | Alternativa ao `.p12`. |
| `EFI_PIX_KEY` | Chave Pix da conta Efí. |
| `EFI_WEBHOOK_URL` | URL registrada na Efí (ex.: `https://www.sistemadiamante.shop/api/webhooks/efi?hmac=<segredo>&ignorar=`). |
| `EFI_WEBHOOK_HMAC` | Segredo comparado no parâmetro `hmac` de cada callback. |
| `EFI_WEBHOOK_SKIP_MTLS` | `1` quando o host do webhook não valida o certificado de cliente da Efí (caso da Vercel). A segurança então depende do HMAC + IP da Efí + releitura da cobrança. |
| `EFI_PAYOUT_KEY` / `EFI_PAYOUT_CPF` | Destino do repasse automático e documento do titular (opcional). |
| `EFI_FEE_PERCENT` | Percentual retido no repasse (padrão `2`). |
| `SUPABASE_SERVICE_ROLE_KEY` | **Obrigatória no modo Efí**: as RPCs de confirmação/repasse só aceitam `service_role`. |

A migração que cria as colunas e RPCs está em `supabase/migrations/20261206120000_efi_deposits.sql` (já aplicada no projeto Supabase). Para registrar o webhook na Efí depois de configurar as variáveis: `node scripts/efi-setup.mjs`.

### Como subir

```bash
# Testar o build e o servidor exatamente como na Vercel:
npm run build
npm start            # http://127.0.0.1:3000

# Rodar suíte de testes:
npm test

# Deploy direto pela CLI da Vercel (ou conectando o repositório no painel da Vercel):
npx vercel --prod
```

---

## Estrutura

```
server.py                   servidor local Python + Playwright bridge (também pode rodar como bridge externo)
vercel.json                 configuração de build, rewrites e functions da Vercel
package.json                scripts de build, simulação local e testes
scripts/build-vercel.mjs    prepara .vercel_public/ e .vercel_server_data/ a partir de public/
scripts/local-vercel-sim.mjs simula a execução da Vercel localmente na porta 3000
lib/clone.mjs               roteamento, fallback dinâmico, auth-switching e rewrite de HTML
api/page.mjs                Serverless Function para páginas e _next/data
api/proxy.mjs               Serverless Function para /api/* (bridge, upstream ou preview estático)
capture.py                  recaptura as rotas do site original
fill_gaps.py                baixa os assets que as páginas referenciam
check_assets.py             verifica referências quebradas
run.sh                      launcher local Python
public/                     o clone capturado
docs/screenshots/           evidências dos testes
```
