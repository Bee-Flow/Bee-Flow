// @typecheck strict
'use strict';

/** A real Studio MCP client and ephemeral HTTP endpoint. Install before loading stores in a test. */
const { test, after } = require('node:test');
const { once } = require('node:events');
const express = require('express');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

const owner = 'studio-test-owner';

function studioMcpClients() {
    process.env.STUDIO_APP_ENGINE = 'pg';
    const { close } = require('./pglitePool').usePglitePool();
    /** @type {import('node:http').Server | undefined} */
    let server;
    /** @type {Set<Client>} */
    const clients = new Set();

    /** @param {'read' | 'write'} level */
    async function connect(level) {
        const address = server?.address();
        if (!address || typeof address === 'string') throw Error('Start the test endpoint before connecting');
        const { token } = await require('../auth/mcpAccess/tokenStore').createToken({
            userId: owner, name: 'Testing ' + level, scopes: { studio: { level } },
        });
        const url = new URL(`http://127.0.0.1:${address.port}/mcp/studio`);
        const client = new Client({ name: 'studio-tests', version: '1' });
        await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
        clients.add(client);
        return client;
    }

    async function start() {
        const users = require('../stores/userStore');
        await users.initDB();
        const apps = require('../stores/studioAppStore');
        await apps.initDB();
        await require('../stores/studioAppDataStore').initDB();
        await require('../stores/mcpTokenStore').initDB();
        test.mock.method(users, 'getUser', async (/** @type {string} */ id) => id === owner ? { id, status: 'active', role: 'admin' } : null);
        test.mock.method(require('../core/entitlements/entitlements'), 'hasCapability', async (/** @type {string} */ cap) => cap === 'app_studio');
        test.mock.method(require('../auth/permissions'), 'hasPermission', async (/** @type {string} */ id, /** @type {string} */ permission) => id === owner && permission === 'manage_apps');
        server = express().use('/mcp/studio', require('../routes/mcpStudio')).listen(0, '127.0.0.1');
        // Avoid an idle close between SDK initialization and the first call on emulated hosts.
        server.keepAliveTimeout = 65_000;
        await once(server, 'listening');
    }

    after(async () => {
        await Promise.all([...clients].map(client => client.close()));
        if (server) {
            server.closeAllConnections();
            const closed = once(server, 'close');
            server.close();
            await closed;
        }
        test.mock.restoreAll();
        await close();
    });

    return { start, connect, owner };
}

module.exports = { studioMcpClients };
