'use strict';

/**
 * API HTTP mínima de layouts (sem framework, só node:http).
 *
 * Rotas:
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
