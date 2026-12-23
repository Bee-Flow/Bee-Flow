const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const express = require('express');
const { shellFallback, hasLocalShell } = require('../src/shellFallback');

test('only the explicit slim build omits the product, the default bundles the offline shell', () => {
    const recipe = fs.readFileSync(path.resolve(__dirname, '../Dockerfile'), 'utf8');
    const [slim, frontend] = recipe.split(' AS frontend-source');
    assert.match(slim, /FROM connector AS slim\s+ENV BEEFLOW_SLIM_IMAGE=1/);
    assert.doesNotMatch(slim, /agent-hub|spa-build|Bee-Flow\.git|frontend-source/i);
    assert.match(frontend, /FROM connector AS runtime\s+COPY --from=spa-build \/source\/agent-hub\/dist \.\/public/);
    assert.doesNotMatch(frontend.split(' AS runtime')[1], /^FROM /m);
    assert.match(slim, /COPY img\/app.svg/);
});

test('missing embed and optional local build work for HaRP and AppAPI', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-shell-'));
    assert.equal(hasLocalShell(dir), false);
    fs.writeFileSync(path.join(dir, 'index.html'), '');
    assert.equal(hasLocalShell(dir), false);
    const app = express();
    app.use(shellFallback(dir));
    const server = app.listen(0, '127.0.0.1');
    t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    await once(server, 'listening');
    const get = name => fetch('http://127.0.0.1:' + server.address().port + name);
    for (const route of ['/', '/index.html']) {
        const response = await get(route + '?ncPath=sample');
        assert.equal(response.status, 503);
        assert.match(response.headers.get('cache-control'), /no-store/);
        const html = await response.text();
        assert.match(html, /Try again/);
        assert.doesNotMatch(html, /sample|<script|https?:/);
    }
    const html = '<script src="assets/demo.js"></script>';
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    assert.equal(hasLocalShell(dir), true);
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets/demo.js'), 'demo');
    assert.equal(await (await get('/')).text(), html);
    assert.ok((await (await get('/index.html')).text()).length > html.length);
    assert.equal(await (await get('/assets/demo.js')).text(), 'demo');
    assert.equal((await get('/assets/missing.js')).status, 404);
});
