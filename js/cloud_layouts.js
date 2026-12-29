/**
 * cloud_layouts.js
 *
 * @fileoverview Salvar/carregar configurações de layout na nuvem
 * (API opcional em server/layouts-api, que guarda no MongoDB Atlas).
 *
 * A URL da API é configurável pelo usuário e fica em
 * localStorage['bingoLayoutsApiBase']. Nenhuma credencial do Mongo
 * passa pelo frontend: o site é estático e o código é público.
 * Se a API estiver fora do ar ou não configurada, o fallback é
 * salvar/carregar no próprio navegador (localStorage), sem quebrar
 * o fluxo de exportar/importar arquivo.
 *
 * @requires window.antennaGenerator (generator.js)
 */

'use strict';

(function () {
    const API_BASE_KEY = 'bingoLayoutsApiBase';
    const API_TOKEN_KEY = 'bingoLayoutsApiToken';
    const FALLBACK_KEY = 'bingoCloudLayoutsFallback';
    // Backend público dos layouts (Render Free). É só a URL da API,
    // nenhuma credencial: a senha do Mongo vive só no servidor.
    // Pode ser trocada via localStorage['bingoLayoutsApiBase'].
    const DEFAULT_API_BASE = 'https://bingo-layouts-api.onrender.com';
    // Render Free hiberna: a primeira chamada pode levar ~1 minuto.
    const FETCH_TIMEOUT_MS = 90000;

    function setStatus(message) {
        const el = document.getElementById('cloud-layouts-status');
        if (el) el.textContent = message;
        console.log('[cloud-layouts]', message);
    }

    function getApiBase() {
        const raw = (localStorage.getItem(API_BASE_KEY) || '').trim();
        return (raw || DEFAULT_API_BASE).replace(/\/+$/, '');
    }

    /**
     * Garante a URL da API: se não estiver configurada, pede ao usuário.
     * Retorna '' se ele cancelar (aí vale o fallback local).
     */
    function ensureApiBase() {
        let base = getApiBase();
        if (base) return base;
        const answer = window.prompt(
            'URL da API de layouts na nuvem (ex.: https://layouts-api.exemplo.com).\n' +
            'Deixe vazio/cancele para salvar só neste navegador (fallback local).',
            ''
        );
        if (answer && answer.trim()) {
            base = answer.trim().replace(/\/+$/, '');
            localStorage.setItem(API_BASE_KEY, base);
            return base;
        }
        return '';
    }

    async function apiFetch(path, options = {}) {
        const base = getApiBase();
        if (!base) throw new Error('API de layouts não configurada.');
        const token = (localStorage.getItem(API_TOKEN_KEY) || '').trim();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(base + path, {
                ...options,
                signal: controller.signal,
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(options.headers || {})
                }
            });
            if (!res.ok) {
                let detail = '';
                try { detail = (await res.json()).error || ''; } catch (e) { /* sem corpo JSON */ }
                throw new Error(`API respondeu ${res.status}${detail ? ': ' + detail : ''}`);
            }
            return await res.json();
        } finally {
            clearTimeout(timer);
        }
    }

    // ---------- Fallback local (localStorage) ----------

    function readFallback() {
        try {
            const parsed = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function saveToFallback(name, config) {
        const items = readFallback();
        const entry = {
            id: 'local-' + Date.now(),
            name,
            config,
            createdAt: new Date().toISOString()
        };
        items.unshift(entry);
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(items.slice(0, 50)));
        return entry;
    }

    // ---------- Ações dos botões ----------

    async function saveToCloud() {
        const generator = window.antennaGenerator;
        if (!generator || typeof generator.getLayoutConfiguration !== 'function') {
            alert('Gerador de layouts ainda não inicializado.');
            return;
        }
        const config = generator.getLayoutConfiguration();
        const defaultName = `${config.layoutType} ${new Date().toLocaleString('pt-BR')}`;
        const name = window.prompt('Nome deste layout:', defaultName);
        if (name === null) return; // cancelou
        const finalName = name.trim() || defaultName;

        const base = ensureApiBase();
        if (base) {
            try {
                setStatus('Salvando na nuvem...');
                const created = await apiFetch('/api/layouts', {
                    method: 'POST',
                    body: JSON.stringify({ name: finalName, config })
                });
                setStatus(`Layout "${finalName}" salvo na nuvem.`);
                alert(`Layout "${finalName}" salvo na nuvem (id ${created.id}).`);
                return;
            } catch (err) {
                console.warn('Falha ao salvar na nuvem, usando fallback local:', err);
            }
        }
        saveToFallback(finalName, config);
        setStatus(`Nuvem indisponível/não configurada: "${finalName}" salvo neste navegador.`);
        alert(
            'Não foi possível salvar na nuvem (API fora do ar ou não configurada).\n' +
            `O layout "${finalName}" foi salvo neste navegador (fallback local) ` +
            'e pode ser carregado pelo botão "Carregar da nuvem".'
        );
    }

    function pickFromList(items, title) {
        if (!items.length) return null;
        const listing = items
            .map((item, i) => `${i + 1}. ${item.name}${item.layoutType ? ' (' + item.layoutType + ')' : ''}`)
            .join('\n');
        const answer = window.prompt(`${title}\n\n${listing}\n\nDigite o número:`, '1');
        if (answer === null) return null;
        const index = parseInt(answer, 10) - 1;
        return items[index] || null;
    }

    async function loadFromCloud() {
        const generator = window.antennaGenerator;
        if (!generator || typeof generator.applyLayoutConfiguration !== 'function') {
            alert('Gerador de layouts ainda não inicializado.');
            return;
        }

        const base = ensureApiBase();
        if (base) {
            try {
                setStatus('Buscando layouts na nuvem...');
                const { layouts } = await apiFetch('/api/layouts');
                const picked = pickFromList(layouts || [], 'Layouts salvos na nuvem:');
                if (!picked) { setStatus(''); return; }
                const doc = await apiFetch(`/api/layouts/${encodeURIComponent(picked.id)}`);
                if (generator.applyLayoutConfiguration(doc.config)) {
                    setStatus(`Layout "${doc.name}" carregado da nuvem.`);
                }
                return;
            } catch (err) {
                console.warn('Falha ao carregar da nuvem, usando fallback local:', err);
            }
        }

        const local = readFallback().map((entry) => ({
            ...entry,
            layoutType: entry.config && entry.config.layoutType
        }));
        const picked = pickFromList(local, 'Nuvem indisponível. Layouts salvos neste navegador:');
        if (!picked) {
            setStatus(local.length ? '' : 'Nenhum layout salvo neste navegador.');
            if (!local.length) {
                alert('Nuvem indisponível/não configurada e nenhum layout salvo neste navegador ainda.');
            }
            return;
        }
        if (generator.applyLayoutConfiguration(picked.config)) {
            setStatus(`Layout "${picked.name}" carregado do navegador (fallback local).`);
        }
    }

    function init() {
        const saveBtn = document.getElementById('cloud-save-btn');
        const loadBtn = document.getElementById('cloud-load-btn');
        if (saveBtn) saveBtn.addEventListener('click', saveToCloud);
        if (loadBtn) loadBtn.addEventListener('click', loadFromCloud);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Exposto para depuração/testes manuais no console.
    window.BingoCloudLayouts = { saveToCloud, loadFromCloud, getApiBase };
})();
