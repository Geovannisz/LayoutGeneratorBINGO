'use strict';

/**
 * Testes da API de layouts com repositório em memória (sem Mongo real).
 * Rodar: npm test   (dentro de server/layouts-api)
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createLayoutsServer } = require('../src/app');
const { MemoryLayoutsRepository } = require('../src/repository');

const SAMPLE_CONFIG = {
    layoutType: 'grid',
    params: { numCols: 12, numRows: 3 },
    currentTileLayout: [[0, 0], [1.5, -2.25]],
    tileGrouping: { cols: 1, rows: 1 }
};

let server;
let base;

before(async () => {
    server = createLayoutsServer({
        repository: new MemoryLayoutsRepository(),
        token: 'segredo-de-teste',
        corsOrigin: '*'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

function postLayout(body, token) {
    return fetch(`${base}/api/layouts`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(body)
    });
}

test('GET /health responde ok e mongoConfigured', async () => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.mongoConfigured, true);
});

test('GET / serve a página visual de status', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /Layouts BINGO na nuvem/);
    assert.match(html, /\/api\/layouts/);
});

test('criar, listar, buscar e apagar um layout', async () => {
    const createRes = await postLayout({ name: 'Grade de teste', config: SAMPLE_CONFIG }, 'segredo-de-teste');
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.ok(created.id);
    assert.equal(created.name, 'Grade de teste');
    assert.deepEqual(created.config, SAMPLE_CONFIG);

    const listRes = await fetch(`${base}/api/layouts`);
    assert.equal(listRes.status, 200);
    const { layouts } = await listRes.json();
    const meta = layouts.find((l) => l.id === created.id);
    assert.ok(meta, 'layout criado aparece na lista');
    assert.equal(meta.layoutType, 'grid');
    assert.equal(meta.tileCount, 2);
    assert.equal(meta.config, undefined, 'lista traz só metadados, sem config');

    const getRes = await fetch(`${base}/api/layouts/${created.id}`);
    assert.equal(getRes.status, 200);
    assert.deepEqual((await getRes.json()).config, SAMPLE_CONFIG);

    const deleteRes = await fetch(`${base}/api/layouts/${created.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer segredo-de-teste' }
    });
    assert.equal(deleteRes.status, 200);

    const goneRes = await fetch(`${base}/api/layouts/${created.id}`);
    assert.equal(goneRes.status, 404);
});

test('escrita sem token é recusada quando LAYOUTS_API_TOKEN está definido', async () => {
    const res = await postLayout({ name: 'Sem token', config: SAMPLE_CONFIG });
    assert.equal(res.status, 401);

    const delRes = await fetch(`${base}/api/layouts/qualquer`, { method: 'DELETE' });
    assert.equal(delRes.status, 401);
});

test('validação rejeita payloads inválidos', async () => {
    const cases = [
        {},
        { name: '', config: SAMPLE_CONFIG },
        { name: 'x'.repeat(121), config: SAMPLE_CONFIG },
        { name: 'ok' },
        { name: 'ok', config: { params: {} } },
        { name: 'ok', config: { layoutType: 'grid' } },
        { name: 'ok', config: { layoutType: 'grid', params: {}, currentTileLayout: [['a', 1]] } },
        { name: 'ok', config: { layoutType: 'grid', params: {}, tileGrouping: { cols: 'a', rows: 1 } } }
    ];
    for (const body of cases) {
        const res = await postLayout(body, 'segredo-de-teste');
        assert.equal(res.status, 400, `esperava 400 para ${JSON.stringify(body).slice(0, 80)}`);
        assert.ok((await res.json()).error);
    }
});

test('sem repositório (MONGODB_URI ausente), /api/* responde 503', async () => {
    const bare = createLayoutsServer({ repository: null });
    await new Promise((resolve) => bare.listen(0, '127.0.0.1', resolve));
    try {
        const bareBase = `http://127.0.0.1:${bare.address().port}`;
        const health = await (await fetch(`${bareBase}/health`)).json();
        assert.equal(health.mongoConfigured, false);
        const res = await fetch(`${bareBase}/api/layouts`);
        assert.equal(res.status, 503);
    } finally {
        bare.close();
    }
});
