'use strict';

/**
 * Repositórios de layouts.
 *
 * MongoLayoutsRepository é o usado em produção (MongoDB Atlas).
 * MemoryLayoutsRepository existe para os testes automatizados rodarem
 * sem um Mongo real; ele implementa a mesma interface.
 *
 * Interface:
 *   create({ name, config }) -> documento salvo { id, name, config, createdAt, updatedAt }
 *   list()                   -> metadados [{ id, name, layoutType, tileCount, createdAt, updatedAt }]
 *   getById(id)              -> documento completo ou null
 *   deleteById(id)           -> true se apagou, false se não existia
 */

function toMetadata(doc) {
    const tiles = doc.config && Array.isArray(doc.config.currentTileLayout)
        ? doc.config.currentTileLayout
        : [];
    return {
        id: doc.id,
        name: doc.name,
        layoutType: doc.config ? doc.config.layoutType : null,
        tileCount: tiles.length,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt
    };
}

class MemoryLayoutsRepository {
    constructor() {
        this.docs = new Map();
        this.seq = 0;
    }

    async create({ name, config }) {
        const now = new Date().toISOString();
        const doc = {
            id: `mem-${++this.seq}`,
            name,
            config: JSON.parse(JSON.stringify(config)),
            createdAt: now,
            updatedAt: now
        };
        this.docs.set(doc.id, doc);
        return JSON.parse(JSON.stringify(doc));
    }

    async list() {
        return [...this.docs.values()]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map(toMetadata);
    }

    async getById(id) {
        const doc = this.docs.get(id);
        return doc ? JSON.parse(JSON.stringify(doc)) : null;
    }

    async deleteById(id) {
        return this.docs.delete(id);
    }
}

class MongoLayoutsRepository {
    constructor(uri, dbName) {
        this.uri = uri;
        this.dbName = dbName || 'bingo_layouts';
        this.clientPromise = null;
    }

    async collection() {
        if (!this.clientPromise) {
            // Require preguiçoso: os testes com repositório em memória
            // não precisam do driver instalado.
            const { MongoClient } = require('mongodb');
            const client = new MongoClient(this.uri, { serverSelectionTimeoutMS: 8000 });
            this.clientPromise = client.connect().then(() => client);
        }
        const client = await this.clientPromise;
        return client.db(this.dbName).collection('layouts');
    }

    async create({ name, config }) {
        const { ObjectId } = require('mongodb');
        const now = new Date();
        const doc = { _id: new ObjectId(), name, config, createdAt: now, updatedAt: now };
        const col = await this.collection();
        await col.insertOne(doc);
        return {
            id: doc._id.toString(),
            name: doc.name,
            config: doc.config,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString()
        };
    }

    async list() {
        const col = await this.collection();
        const docs = await col.find({}, {
            projection: { name: 1, createdAt: 1, updatedAt: 1, 'config.layoutType': 1, 'config.currentTileLayout': 1 }
        }).sort({ createdAt: -1 }).limit(200).toArray();
        return docs.map((doc) => toMetadata({
            id: doc._id.toString(),
            name: doc.name,
            config: doc.config,
            createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
            updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt
        }));
    }

    async getById(id) {
        const { ObjectId } = require('mongodb');
        if (!ObjectId.isValid(id)) return null;
        const col = await this.collection();
        const doc = await col.findOne({ _id: new ObjectId(id) });
        if (!doc) return null;
        return {
            id: doc._id.toString(),
            name: doc.name,
            config: doc.config,
            createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
            updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt
        };
    }

    async deleteById(id) {
        const { ObjectId } = require('mongodb');
        if (!ObjectId.isValid(id)) return false;
        const col = await this.collection();
        const result = await col.deleteOne({ _id: new ObjectId(id) });
        return result.deletedCount === 1;
    }
}

module.exports = { MemoryLayoutsRepository, MongoLayoutsRepository, toMetadata };
