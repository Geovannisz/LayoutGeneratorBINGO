'use strict';

/**
 * API HTTP mínima de layouts (sem framework, só node:http).
 *
 * Rotas:
 *   GET    /                 -> página visual de status e layouts salvos
 *   GET    /health           -> { ok, mongoConfigured }
 *   POST   /api/layouts      -> cria { name, config }            (token se configurado)
 *   GET    /api/layouts      -> lista metadados
 *   GET    /api/layouts/:id  -> documento completo
 *   DELETE /api/layouts/:id  -> apaga                            (token se configurado)
 *
 * Sem repositório (MONGODB_URI ausente), /api/* responde 503 e o
 * frontend cai no fallback local (localStorage/arquivo).
 */

const http = require('node:http');

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB: config de layout é pequena
const MAX_NAME_LENGTH = 120;
const MAX_TILES = 10000;

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Valida o corpo de POST /api/layouts. Retorna { error } ou { name, config }. */
function validateLayoutPayload(body) {
    if (!isPlainObject(body)) {
        return { error: 'Corpo deve ser um objeto JSON { name, config }.' };
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > MAX_NAME_LENGTH) {
        return { error: `name é obrigatório (1 a ${MAX_NAME_LENGTH} caracteres).` };
    }
    const config = body.config;
    if (!isPlainObject(config)) {
        return { error: 'config é obrigatório e deve ser um objeto.' };
    }
    if (typeof config.layoutType !== 'string' || !config.layoutType.trim()) {
        return { error: 'config.layoutType é obrigatório (string).' };
    }
    if (!isPlainObject(config.params)) {
        return { error: 'config.params é obrigatório (objeto).' };
    }
    if (config.currentTileLayout !== undefined) {
        if (!Array.isArray(config.currentTileLayout) || config.currentTileLayout.length > MAX_TILES) {
            return { error: `config.currentTileLayout deve ser um array com no máximo ${MAX_TILES} tiles.` };
        }
        const valid = config.currentTileLayout.every(
            (tile) => Array.isArray(tile) && tile.length >= 2 &&
                Number.isFinite(tile[0]) && Number.isFinite(tile[1])
        );
        if (!valid) {
            return { error: 'config.currentTileLayout deve conter pares [x, y] numéricos.' };
        }
    }
    if (config.tileGrouping !== undefined) {
        const g = config.tileGrouping;
        if (!isPlainObject(g) || !Number.isFinite(g.cols) || !Number.isFinite(g.rows)) {
            return { error: 'config.tileGrouping deve ser { cols, rows } numéricos.' };
        }
    }
    return { name, config };
}

const HOME_PAGE = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Layouts BINGO na nuvem</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
         background: #0b1020; color: #e8ecf8; }
  main { max-width: 760px; margin: 0 auto; padding: 40px 20px 64px; }
  h1 { font-size: 1.9rem; margin: 0 0 6px; }
  .sub { color: #9aa7c7; margin: 0 0 28px; }
  .card { background: #141b33; border: 1px solid #26315c; border-radius: 14px;
          padding: 18px 20px; margin-bottom: 18px; }
  .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: #f5b544; flex: none; }
  .dot.ok { background: #3ddc84; }
  .dot.bad { background: #ff5c5c; }
  button { background: #2b4bd8; color: #fff; border: 0; border-radius: 9px;
           padding: 9px 16px; font-size: .95rem; cursor: pointer; }
  button:hover { background: #3a5be0; }
  button:disabled { opacity: .55; cursor: wait; }
  a { color: #8fb0ff; }
  .links { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 10px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { padding: 12px 2px; border-bottom: 1px solid #26315c; }
  li:last-child { border-bottom: 0; }
  .name { font-weight: 600; }
  .meta { color: #9aa7c7; font-size: .9rem; margin-top: 3px; }
  .empty, .error { color: #9aa7c7; }
  .error { color: #ff9a9a; }
  h2 { font-size: 1.15rem; margin: 0 0 10px; }
</style>
</head>
<body>
<main>
  <h1>Layouts BINGO na nuvem</h1>
  <p class="sub">Backend dos layouts salvos do Gerador de Layouts de Antenas BINGO.</p>

  <section class="card">
    <div class="row">
      <span class="dot" id="dot"></span>
      <span id="status">Verificando o serviço…</span>
    </div>
    <div class="links">
      <a href="https://layout.bingotelescope.org">Abrir o gerador de layouts</a>
      <a href="/health">/health</a>
      <a href="/api/layouts">/api/layouts</a>
    </div>
  </section>

  <section class="card">
    <div class="row" style="justify-content: space-between;">
      <h2>Layouts salvos</h2>
      <button id="refresh" type="button">Atualizar</button>
    </div>
    <div id="list"><p class="empty">Carregando…</p></div>
  </section>
</main>
<script>
  var dot = document.getElementById('dot');
  var statusEl = document.getElementById('status');
  var listEl = document.getElementById('list');
  var refreshBtn = document.getElementById('refresh');

  function setStatus(text, cls) {
    statusEl.textContent = text;
    dot.className = 'dot' + (cls ? ' ' + cls : '');
  }

  function showMessage(text, cls) {
    listEl.textContent = '';
    var p = document.createElement('p');
    p.className = cls || 'empty';
    p.textContent = text;
    listEl.appendChild(p);
  }

  function renderLayouts(layouts) {
    if (!layouts.length) {
      showMessage('Nenhum layout salvo ainda. Gere um layout e clique em “Salvar na nuvem”.');
      return;
    }
    listEl.textContent = '';
    var ul = document.createElement('ul');
    layouts.forEach(function (layout) {
      var li = document.createElement('li');
      var name = document.createElement('div');
      name.className = 'name';
      name.textContent = layout.name || '(sem nome)';
      var meta = document.createElement('div');
      meta.className = 'meta';
      var parts = [];
      if (layout.layoutType) parts.push('tipo: ' + layout.layoutType);
      if (typeof layout.tileCount === 'number') parts.push(layout.tileCount + ' tiles');
      if (layout.createdAt) {
        var d = new Date(layout.createdAt);
        if (!isNaN(d)) parts.push(d.toLocaleString('pt-BR'));
      }
      meta.textContent = parts.join(' · ');
      li.appendChild(name);
      li.appendChild(meta);
      ul.appendChild(li);
    });
    listEl.appendChild(ul);
  }

  async function load() {
    refreshBtn.disabled = true;
    setStatus('Verificando o serviço…', '');
    showMessage('Carregando…');
    try {
      var healthRes = await fetch('/health');
      var health = await healthRes.json();
      if (!health.ok) throw new Error('health');
      setStatus(health.mongoConfigured
        ? 'Serviço no ar e MongoDB configurado.'
        : 'Serviço no ar, mas o MongoDB não está configurado.', health.mongoConfigured ? 'ok' : 'bad');
    } catch (e) {
      setStatus('Não consegui falar com o serviço.', 'bad');
    }
    try {
      var res = await fetch('/api/layouts');
      var body = await res.json();
      if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
      renderLayouts(body.layouts || []);
    } catch (e) {
      showMessage('Banco de dados indisponível no momento. Tente atualizar em instantes.', 'error');
    } finally {
      refreshBtn.disabled = false;
    }
  }

  refreshBtn.addEventListener('click', load);
  load();
</script>
</body>
</html>
`;

function createLayoutsServer({ repository = null, token = '', corsOrigin = '*' } = {}) {
    function sendJson(res, status, payload) {
        const body = JSON.stringify(payload);
        res.writeHead(status, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(body),
            'Access-Control-Allow-Origin': corsOrigin,
            'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-token'
        });
        res.end(body);
    }

    function sendHtml(res, status, html) {
        res.writeHead(status, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': Buffer.byteLength(html)
        });
        res.end(html);
    }

    function isAuthorized(req) {
        if (!token) return true;
        const auth = req.headers.authorization || '';
        const bearer = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
        return bearer === token || req.headers['x-api-token'] === token;
    }

    function readBody(req) {
        return new Promise((resolve, reject) => {
            const chunks = [];
            let size = 0;
            req.on('data', (chunk) => {
                size += chunk.length;
                if (size > MAX_BODY_BYTES) {
                    reject(Object.assign(new Error('Corpo muito grande.'), { status: 413 }));
                    req.destroy();
                    return;
                }
                chunks.push(chunk);
            });
            req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            req.on('error', reject);
        });
    }

    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://localhost');
            const path = url.pathname.replace(/\/+$/, '') || '/';

            if (req.method === 'OPTIONS') {
                sendJson(res, 204, {});
                return;
            }

            if (path === '/' && req.method === 'GET') {
                sendHtml(res, 200, HOME_PAGE);
                return;
            }

            if (path === '/health' && req.method === 'GET') {
                sendJson(res, 200, { ok: true, mongoConfigured: Boolean(repository) });
                return;
            }

            const idMatch = path.match(/^\/api\/layouts\/([^/]+)$/);
            const isCollection = path === '/api/layouts';
            if (!isCollection && !idMatch) {
                sendJson(res, 404, { error: 'Rota não encontrada.' });
                return;
            }

            if (!repository) {
                sendJson(res, 503, {
                    error: 'MongoDB não configurado no servidor (MONGODB_URI ausente). Use o fallback local.'
                });
                return;
            }

            if (isCollection && req.method === 'GET') {
                sendJson(res, 200, { layouts: await repository.list() });
                return;
            }

            if (isCollection && req.method === 'POST') {
                if (!isAuthorized(req)) {
                    sendJson(res, 401, { error: 'Token de escrita inválido ou ausente.' });
                    return;
                }
                let body;
                try {
                    body = JSON.parse(await readBody(req));
                } catch (err) {
                    sendJson(res, err.status || 400, { error: err.status ? err.message : 'JSON inválido.' });
                    return;
                }
                const validated = validateLayoutPayload(body);
                if (validated.error) {
                    sendJson(res, 400, { error: validated.error });
                    return;
                }
                const created = await repository.create(validated);
                sendJson(res, 201, created);
                return;
            }

            if (idMatch && req.method === 'GET') {
                const doc = await repository.getById(decodeURIComponent(idMatch[1]));
                if (!doc) {
                    sendJson(res, 404, { error: 'Layout não encontrado.' });
                    return;
                }
                sendJson(res, 200, doc);
                return;
            }

            if (idMatch && req.method === 'DELETE') {
                if (!isAuthorized(req)) {
                    sendJson(res, 401, { error: 'Token de escrita inválido ou ausente.' });
                    return;
                }
                const deleted = await repository.deleteById(decodeURIComponent(idMatch[1]));
                if (!deleted) {
                    sendJson(res, 404, { error: 'Layout não encontrado.' });
                    return;
                }
                sendJson(res, 200, { ok: true });
                return;
            }

            sendJson(res, 405, { error: 'Método não permitido.' });
        } catch (err) {
            console.error('Erro na API de layouts:', err);
            if (!res.headersSent) {
                sendJson(res, 503, { error: 'Banco de dados indisponível no momento.' });
            } else {
                res.end();
            }
        }
    });

    return server;
}

module.exports = { createLayoutsServer, validateLayoutPayload };
