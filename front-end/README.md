# CampaignFlow — Front-end

Interface web para operar a API CampaignFlow: criar campanhas com variáveis, importar contatos de planilhas, revisar e iniciar o disparo, e acompanhar métricas e mensagens em tempo real.

Construída **sem framework, sem build e sem dependências npm**: apenas HTML5, CSS3 e JavaScript puro (ES Modules). A API é o centro do projeto; o front-end apenas consome os endpoints existentes do backend.

## Pré-requisitos

- **Backend rodando** (PostgreSQL, Redis e API via Docker Compose) — veja o [README da raiz](../README.md).
- **Node.js 18+** (testado no Node 24) apenas para executar o servidor estático local e os testes nativos do Node.
- Navegador moderno com suporte a ES Modules.

Não é necessário executar `npm install`: o projeto não possui dependências.

## Como rodar

### 1. Suba o backend

Na raiz do repositório:

```bash
docker compose up -d --build
```

Confirme que a API está saudável em `http://localhost:3000/health` (deve responder `{"status":"ok", ...}`). A documentação Swagger fica em `http://localhost:3000/docs`.

### 2. Suba o front-end

```bash
cd front-end
npm start
# ou: node server.mjs
```

Abra `http://localhost:5173`.

### Proxy e configuração

O servidor `server.mjs` usa apenas módulos nativos do Node. Ele serve os arquivos estáticos da pasta `front-end/` e faz proxy de `/campaigns` e `/health` para a API, evitando a necessidade de alterar o CORS do backend.

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `5173` | Porta do servidor do front-end |
| `API_TARGET` | `http://localhost:3000` | Endereço da API para onde o proxy encaminha `/campaigns` e `/health` |

Exemplo:

```bash
PORT=8080 API_TARGET=http://localhost:3000 node server.mjs
```

Se a API estiver indisponível, o proxy responde `502` com uma mensagem explicativa e o cabeçalho mostra o status **API offline**. Para usar a API em outra origem sem proxy, altere `API_BASE_URL` em [`js/config.js`](js/config.js) e habilite CORS no backend.

## Scripts

| Comando | O que faz |
|---|---|
| `npm start` / `npm run dev` | Inicia o servidor estático + proxy em `http://localhost:5173` |
| `npm test` | Executa os testes unitários com o runner nativo do Node (`node --test tests/*.test.mjs`) |

## Funcionalidades

### Painel de campanhas (`#/`)

- Hero minimalista com atalho de criação rápida: digite o nome da nova campanha e envie — a página de criação abre com o nome já preenchido.
- Resumo no topo (campanhas, em andamento, concluídas).
- **Lista de campanhas** pensada para muitos registros, com colunas de campanha (nome + template), status, contatos, data de criação e ação de abrir.
- **Pesquisa por nome** em tempo real, sem diferenciar maiúsculas/minúsculas ou acentos.
- **Filtro por status** (Todas, Rascunho, Processando, Concluída) com contadores por categoria.
- **Ordenação** por mais recentes, mais antigas, nome (A–Z) e nome (Z–A).
- **Paginação** no cliente (8 campanhas por página) com contagem de resultados; filtros e busca reiniciam para a primeira página.
- Estado vazio com CTA, estado sem resultados com “Limpar filtros”, skeleton de carregamento e estado de erro com tentativa novamente.
- Indicador de saúde da API (`API online`, `API instável`, `API offline`) consultando `/health`.

### Nova campanha (`#/campanhas/nova`)

- Nome da campanha e mensagem com validação local.
- **Inserção visual de variáveis**: botão “Inserir variável” abre um popover no ponto do cursor do texto. O nome digitado é normalizado (sem acentos, minúsculas, `snake_case`) e pré-visualizado antes de inserir.
- Chips das variáveis obrigatórias detectadas no template permitem reinserir a variável na posição do cursor.
- Avisos para placeholders malformados (`{{ nome inválido }}`) e para `{{` sem fechamento.
- Pré-visualização em bolha com valores de exemplo editáveis por variável.
- Etapa 1 de 3 do indicador de progresso; ao criar, a campanha é salva pelo `POST /campaigns` e o usuário segue para a tela da campanha.

### Campanha em rascunho (`#/campanhas/:id`)

Fluxo em três etapas: **Mensagem (fixa) → Contatos → Revisão e início**.

**Contatos**

- Upload por clique, arrastar e soltar ou teclado, aceitando `.xlsx`, `.xls` e `.csv`.
  - `.xlsx`/`.xls` são lidos com o SheetJS vendorizado em [`vendor/xlsx.full.min.js`](vendor/xlsx.full.min.js) (licença em [`vendor/xlsx.LICENSE`](vendor/xlsx.LICENSE)).
  - `.csv` usa um parser próprio com detecção de separador (`,` `;` ou tab), aspas, quebras de linha dentro de aspas e BOM UTF-8.
- Mapeamento automático das colunas: a coluna de telefone é detectada por sinônimos (`telefone`, `celular`, `whatsapp`, `número`, `phone`, `mobile` etc.) e cada variável do template busca uma coluna com nome equivalente. O usuário pode ajustar ou limpar o mapeamento.
- Prévia local em tabela com total, válidos e inválidos, filtros (Todos / Válidos / Inválidos), busca por telefone e paginação.
- Erros locais exibidos por linha: telefone ausente, formato inválido, duplicado na planilha e variável faltando.
- Downloads em CSV: modelo de planilha, linhas com erro da prévia e erros retornados pela API.
- O envio manda **todas as linhas** para `POST /campaigns/:id/contacts`; a API é a fonte oficial da validação. Contatos inválidos também são enviados, ficam registrados para auditoria e não recebem mensagens.
- O card de resultado mostra os números retornados pela API, lista os inválidos com motivo e código originais e libera o avanço para a revisão.
- É possível enviar outra planilha na mesma campanha; novos envios adicionam contatos ao lote e telefones já válidos voltam como `duplicate_phone`.

**Revisão e início**

- Resumo de contatos válidos, inválidos e total, avisos sobre inválidos e sobre a irreversibilidade do início.
- Pré-visualização do template e chips de variáveis.
- Botão “Iniciar campanha” abre um modal de confirmação; ao confirmar, chama `POST /campaigns/:id/start` e troca a tela para o acompanhamento.

### Acompanhamento (`#/campanhas/:id` para campanhas `processing`/`completed`)

- Cabeçalho com status, data de criação e botão “Atualizar”.
- Hero com progresso do disparo (processadas/total) e contadores de fila/processamento.
- Oito cartões de métricas: total de contatos, contatos inválidos, pendentes, em processamento, enviadas, entregues, lidas e falhas, vindos de `GET /campaigns/:id/metrics`.
- **Polling automático a cada 2,5 s** enquanto a campanha está `processing` (consulta campanha, métricas e mensagens em modo silencioso). Ao concluir, a atualização automática é pausada.
- Tabela de mensagens de `GET /campaigns/:id/messages` com filtro por status, paginação (10 por página) e estados de carregamento/erro/vazio.
- Clique ou Enter/Espaço em uma linha abre um **drawer de detalhes** (`GET /campaigns/:id/messages/:messageId`) com o texto final enviado (`body`, com as variáveis já substituídas), status, tentativas, motivo da falha traduzido + código original, ID no provedor e datas de cada etapa. Fecha com Esc, botão ou clique no overlay.

### Erros e estados

- Rotas desconhecidas mostram “Página não encontrada”; campanha inexistente ou com ID inválido mostra “Campanha não encontrada”.
- Falhas de rede exibem mensagens em pt-BR com opção de tentar novamente onde aplicável.
- Toasts para confirmações e erros de operações assíncronas.

## Planilhas e regras de validação

- A primeira linha não vazia é o cabeçalho; linhas totalmente vazias são ignoradas. Cabeçalhos em branco viram `Coluna A`, `Coluna B` etc. e nomes repetidos recebem sufixo `(2)`.
- Células numéricas são convertidas para texto sem notação científica (importante para telefones).
- Telefone válido segue a mesma regra do backend: `^\+?[1-9]\d{9,14}$` (10 a 15 dígitos, `+` opcional, sem separadores).
- Duplicidade na prévia só é considerada contra telefones de linhas **válidas** anteriores; uma linha inválida não reserva o telefone.
- Telefones terminados em `0000` passam na validação de formato de propósito: o provedor fake os rejeita como `invalid_number`, e a falha aparece nas métricas e no detalhe da mensagem.
- A prévia local é uma checagem antecipada; a validação definitiva (incluindo duplicados contra contatos já persistidos) é sempre feita pela API.

## Exemplos

Em [`exemplos/`](exemplos/):

- [`contatos-valido.csv`](exemplos/contatos-valido.csv) — três contatos válidos.
- [`contatos-com-problemas.csv`](exemplos/contatos-com-problemas.csv) — contém telefone duplicado, formato inválido, telefone ausente e variável faltando.
- [`contatos-exemplo.xlsx`](exemplos/contatos-exemplo.xlsx) — planilha Excel com 12 contatos baseada nos exemplos: 8 válidos e 4 com problemas (duplicado, formato inválido, telefone ausente e variável faltando).

Os links também aparecem na tela de importação, e o botão “Baixar modelo CSV” gera um modelo com o cabeçalho de telefone + variáveis do template.

## Visual

- Estética minimalista inspirada em referência fintech: fundo quase branco (`#fbfbfa`), tipografia preta em destaque, azul suave como único acento (`#2f7df6`), botões primários em azul claro, bordas finas, cantos discretos e bastante espaço em branco.
- Faixa superior escura de anúncio, cabeçalho branco com navegação centralizada, marca em raio azul e indicador de saúde da API em estilo etiqueta.
- Tipografia **Inter Tight** (títulos) e **Inter** (texto), com fallback para fontes do sistema.
- Fundo limpo, sem texturas ou palavras de fundo; apenas superfícies brancas e bordas finas.
- Tokens de design em [`css/tokens.css`](css/tokens.css); layout em [`css/layout.css`](css/layout.css); componentes em [`css/components.css`](css/components.css); telas em [`css/views.css`](css/views.css).
- Layout responsivo verificado em 1440, 1024, 768, 390 e 360 px, sem overflow horizontal e com `visualViewport` consistente em mobile; tabelas e listas de filtros têm rolagem interna em telas estreitas.
- Recursos de acessibilidade: skip link, foco visível, `aria-*`, fechamento de modais/drawer com Esc e suporte a teclado em ações-chave.

## Testes

```bash
cd front-end
npm test
```

São 32 testes unitários usando `node:test`, cobrindo:

- normalização e extração de variáveis, placeholders malformados e inserção no cursor ([`tests/template.test.mjs`](tests/template.test.mjs));
- detecção de coluna de telefone, mapeamento automático, prévia local, duplicidade e tradução de erros ([`tests/contacts.test.mjs`](tests/contacts.test.mjs));
- parser CSV, normalização de cabeçalhos/linhas e erros de leitura ([`tests/spreadsheet.test.mjs`](tests/spreadsheet.test.mjs));
- geração dos CSVs de modelo, erros da prévia e erros da API ([`tests/csv.test.mjs`](tests/csv.test.mjs));
- busca sem acentos/caixa, filtro por status, contagem por status, ordenações e paginação da lista de campanhas ([`tests/campaign-list.test.mjs`](tests/campaign-list.test.mjs)).

O fluxo completo também foi validado contra a API real (Docker Compose) em navegador: criação de campanha com variáveis, upload de CSV e de `.xlsx`/`.xls` gerados, mapeamento, filtros e busca, envio de lote com inválidos, revisão, início com confirmação, polling até conclusão, paginação e filtros de mensagens, drawer de mensagem enviada e de mensagem com falha, downloads de CSV, estados de erro, busca/filtros/ordenação/paginação da lista de campanhas (inclusive com 15 campanhas simuladas) e verificação de responsividade em 1440, 1024, 768, 390 e 360 px.

## Estrutura de arquivos

```text
front-end/
├── index.html                 # Shell da SPA (cabeçalho, nav, saúde da API, #app)
├── server.mjs                 # Servidor estático + proxy sem dependências
├── package.json               # Scripts start/dev/test (sem dependências)
├── assets/favicon.svg
├── css/
│   ├── tokens.css             # Design tokens, reset, animações
│   ├── layout.css             # Header, main, footer, container, página
│   ├── components.css         # Botões, chips, modal, drawer, tabelas, etc.
│   └── views.css              # Estilos específicos das telas
├── exemplos/                  # Planilhas CSV de exemplo
├── vendor/                    # SheetJS vendorizado + licença
├── js/
│   ├── app.js                 # Router por hash, shell e saúde da API
│   ├── api.js                 # Cliente HTTP da API + ApiError
│   ├── config.js              # API_BASE_URL (vazio = mesmo domínio via proxy)
│   ├── dom.js                 # Helpers de criação de elementos DOM
│   ├── icons.js               # Ícones SVG inline e marca
│   ├── toast.js               # Notificações
│   ├── ui.js                  # Badges, alerts, bolha, steps, modal, estados
│   ├── template.js            # Variáveis do template, segmentos, inserção
│   ├── contacts.js            # Regras de telefone, mapeamento, prévia local
│   ├── spreadsheet.js         # Leitura de CSV e Excel
│   ├── csv.js                 # Geração/download dos CSVs
│   ├── format.js              # Rótulos e formatação pt-BR
│   ├── campaign-list.js       # Busca, filtro, ordenação e paginação da lista
│   ├── components/
│   │   ├── variable-editor.js
│   │   ├── spreadsheet-importer.js
│   │   └── message-drawer.js
│   └── views/
│       ├── dashboard.js
│       ├── new-campaign.js
│       ├── campaign-detail.js
│       ├── draft-campaign.js
│       └── tracking.js
└── tests/                     # Testes unitários (node:test)
```

## Limitações e fora de escopo

- Não há autenticação/login — a API do desafio não exige autenticação.
- Não é possível editar ou excluir campanhas, templates ou contatos: a API não oferece essas operações; a mensagem é definida na criação da campanha.
- Os estados `delivered` e `read` dependem de webhooks recebidos pelo backend; o front-end não simula webhooks.
- Não há exclusão/limpeza de campanhas pela interface nem cancelamento de campanha após o início.
- O front-end depende do servidor local (`server.mjs`) ou de um proxy reverso equivalente para acessar a API sem alterar CORS no backend.
- O SheetJS é vendorizado localmente e não é atualizado automaticamente; a aplicação foi pensada para navegadores modernos com ES Modules nativos.
- A interface não mantém estado entre recarregamentos (filtros, página e formulário em andamento são perdidos ao atualizar a página).
