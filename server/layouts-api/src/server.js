'use strict';

/**
 * Ponto de entrada da API de layouts.
 *
 * Variáveis de ambiente:
 *   MONGODB_URI       string de conexão do Atlas (sem ela, /api/* responde 503)
 *   MONGODB_DB        nome do banco (default: bingo_layouts)
 *   PORT              porta HTTP (default: 3000)
 *   HOST              interface de escuta (default: todas; use 127.0.0.1 atrás de proxy)
 *   CORS_ORIGIN       origem autorizada do site estático (default: *)
 *   LAYOUTS_API_TOKEN token opcional exigido em POST/DELETE
 *
 * A credencial do Mongo vive só aqui, no servidor. Nunca coloque
 * MONGODB_URI no frontend: o site é estático e o código é público.
 */

const { createLayoutsServer } = require('./app');
const { MongoLayoutsRepository } = require('./repository');

const uri = process.env.MONGODB_URI || '';
const repository = uri
    ? new MongoLayoutsRepository(uri, process.env.MONGODB_DB || 'bingo_layouts')
    : null;

if (!repository) {
    console.warn('MONGODB_URI não definida: /api/* responderá 503 (frontend usa fallback local).');
}

const port = Number(process.env.PORT) || 3000;
const server = createLayoutsServer({
    repository,
    token: process.env.LAYOUTS_API_TOKEN || '',
    corsOrigin: process.env.CORS_ORIGIN || '*'
});

const host = process.env.HOST || undefined;
server.listen(port, host, () => {
    console.log(`API de layouts ouvindo em ${host || '0.0.0.0'}:${port} (Mongo ${repository ? 'configurado' : 'NÃO configurado'}).`);
});
