# API de Layouts (MongoDB Atlas, opcional)

Backend mínimo que guarda as configurações de layout do Gerador de Layouts
BINGO no MongoDB Atlas, para os botões **Salvar na nuvem** / **Carregar da
nuvem** do site. É opcional: sem ele, o site continua funcionando com
exportar/importar arquivo e com o fallback em `localStorage`.

> A string de conexão do Mongo (`MONGODB_URI`, com senha) vive **só** neste
> servidor, em variável de ambiente. Nunca coloque credencial no frontend:
> o site é estático e o código é público.

## Rodar localmente

Requer Node >= 18.

```bash
cd server/layouts-api
npm install
cp .env.example .env   # preencha MONGODB_URI com a do Atlas
MONGODB_URI="mongodb+srv://..." npm start
```

Sem `MONGODB_URI`, o servidor sobe mas `/api/*` responde `503` e o site usa
o fallback local — útil para testar a degradação.

## Variáveis de ambiente

| Variável | Obrigatória | Descrição |
|---|---|---|
| `MONGODB_URI` | sim (p/ nuvem) | String de conexão do Atlas, com usuário/senha do dono |
| `MONGODB_DB` | não | Banco (default `bingo_layouts`), coleção `layouts` |
| `PORT` | não | Porta HTTP (default `3000`) |
| `CORS_ORIGIN` | não | Origem do site autorizada (default `*`; restrinja em produção) |
| `LAYOUTS_API_TOKEN` | não | Se definido, `POST`/`DELETE` exigem `Authorization: Bearer <token>` |

## Rotas

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/health` | `{ ok, mongoConfigured }` |
| `POST` | `/api/layouts` | Cria `{ name, config }` (config no mesmo formato do exportar/importar) |
| `GET` | `/api/layouts` | Lista metadados (id, nome, tipo, nº de tiles, datas) |
| `GET` | `/api/layouts/:id` | Documento completo |
| `DELETE` | `/api/layouts/:id` | Apaga |

## Deploy

Qualquer hospedagem Node serve (Render, Railway, Fly.io, VPS...): aponte o
start para `node src/server.js`, defina as variáveis acima e libere no Atlas
(Network Access) o IP de saída do servidor. Depois, no navegador, configure
a URL pública da API em `localStorage` (`bingoLayoutsApiBase`) — o próprio
botão **Salvar na nuvem** pede a URL na primeira vez.

## Testes

```bash
npm test
```

Os testes usam um repositório em memória com a mesma interface do Mongo;
não precisam de Atlas nem de rede.
