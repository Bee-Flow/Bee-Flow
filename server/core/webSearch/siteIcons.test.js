'use strict';

/**
 * The icons of the sites a web search found (core/webSearch/siteIcons.mts): which address is asked, what counts as
 * an icon, the caps on size, time and number, what is remembered, and who they are kept for. The web and the
 * storage are fakes; one case runs the real safeFetch against private addresses.
 *
 * Run: cd server && node --test core/webSearch/siteIcons.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    findSiteIcons, iconFormat, createIconMemo, siteIconsOn, siteIconsPerSearch, siteIconMaxBytes, siteIconsMs,
} = require('./siteIcons.mts');
const { PNG_HEAD, SVG, answer, web, stalled, fakeStorage, withEnv } = require('./webCopies.fixture');

/** An ICO file: the header, `entries` directory entries, and the first entry's `data` bytes right after them. */
function ico({ entries = 1, data = 40 } = {}) {
    const bytes = Buffer.alloc(6 + 16 * entries + data);
    bytes.writeUInt16LE(1, 2);
    bytes.writeUInt16LE(entries, 4);
    bytes[6] = 32;
    bytes[7] = 32;
    bytes.writeUInt32LE(data, 14);
    bytes.writeUInt32LE(6 + 16 * entries, 18);
    return bytes;
}

const ICO = ico();
const HTML = Buffer.from('<!doctype html><html><head><title>Not found</title></head><body>No such page.</body></html>');
const OWNER = { userId: 'u1' };
const OWN_ICON = /^\/api\/storage\/file\/users\/u1\/images\/web-icon-[0-9a-f]{40}\.(ico|png)$/;
const source = (host, path = '/page') => ({ url: `https://${host}${path}`, host: host.startsWith('www.') ? host.slice(4) : host });

/** A fake web and storage, with a memo of their own; `clock` moves the memo's time. */
function world(route, { available = true } = {}) {
    const site = web(route);
    const storage = fakeStorage({ available });
    const clock = { t: Date.parse('2026-12-08T10:00:00Z') };
    const memo = createIconMemo(() => clock.t);
    return { storage, clock, urls: () => site.asked.map((a) => a.url), asked: site.asked, deps: { fetchImpl: site.fetchImpl, storage, memo } };
}

test('iconFormat: png, jpeg, gif, webp and ico by signature; SVG, HTML and a header that only looks like ICO are not icons', () => {
    assert.equal(iconFormat(PNG_HEAD), 'png');
    assert.equal(iconFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])), 'jpeg');
    assert.equal(iconFormat(Buffer.from('GIF89a......')), 'gif');
    assert.equal(iconFormat(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'webp');
    assert.equal(iconFormat(ICO), 'ico');
    assert.equal(iconFormat(ico({ entries: 3, data: 64 })), 'ico');
    assert.equal(iconFormat(SVG), null);
    assert.equal(iconFormat(HTML), null);
    assert.equal(iconFormat(Buffer.alloc(0)), null);
    assert.equal(iconFormat(Buffer.from([0, 0, 1, 0])), null, 'the four bytes alone');
    assert.equal(iconFormat(ICO.subarray(0, ICO.length - 1)), null, 'an entry that runs past the end');
    assert.equal(iconFormat(ico({ entries: 0 })), null, 'no entries');
    const cursor = ico();
    cursor[2] = 2;
    assert.equal(iconFormat(cursor), null, 'a cursor file');
    const avif = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif'), Buffer.from([0, 0, 0, 0]), Buffer.from('avifmif1miaf')]);
    assert.equal(iconFormat(avif), null);
});

test('the site\'s /favicon.ico is kept as the member\'s own file and served as an icon; the sources of one site share it', async () => {
    const w = world((url) => answer(url.includes('b.example') ? PNG_HEAD : ICO));
    const icons = await findSiteIcons([source('a.example', '/one'), source('www.b.example'), source('a.example', '/two')], { owner: OWNER, deps: w.deps });
    assert.deepEqual([...icons.keys()], ['a.example', 'b.example']);
    for (const address of icons.values()) assert.match(address, OWN_ICON);
    assert.deepEqual(w.urls().sort(), ['https://a.example/favicon.ico', 'https://www.b.example/favicon.ico']);
    const types = [...w.storage.files.entries()].map(([key, file]) => `${key.split('.').pop()} ${file.contentType}`).sort();
    assert.deepEqual(types, ['ico image/x-icon', 'png image/png']);
});

test('the icon a page of the site declared is asked first; when that is no icon, the site\'s /favicon.ico', async () => {
    const declared = new Map([['a.example', 'https://cdn.example/a-180.png'], ['b.example', 'https://cdn.example/b.svg']]);
    const w = world((url) => answer(url.endsWith('.svg') ? SVG : PNG_HEAD));
    const icons = await findSiteIcons([source('a.example'), source('b.example')], { owner: OWNER, declared, deps: w.deps });
    assert.equal(icons.size, 2);
    assert.deepEqual(w.urls().sort(), ['https://b.example/favicon.ico', 'https://cdn.example/a-180.png', 'https://cdn.example/b.svg']);
    // A declared address that is not https never leaves: the default icon is asked instead.
    const plain = world(() => answer(ICO));
    await findSiteIcons([source('c.example')], { owner: OWNER, declared: new Map([['c.example', 'http://c.example/i.png']]), deps: plain.deps });
    assert.deepEqual(plain.urls(), ['https://c.example/favicon.ico']);
});

test('an SVG, an HTML error page (whatever type it announces) and an error answer are not icons: nothing is kept', async () => {
    const bodies = {
        'https://svg.example/favicon.ico': answer(SVG, { type: 'image/x-icon' }),
        'https://html.example/favicon.ico': answer(HTML, { type: 'image/png' }),
        'https://gone.example/favicon.ico': answer(ICO, { status: 404 }),
        'https://empty.example/favicon.ico': answer(Buffer.alloc(0)),
    };
    const w = world((url) => bodies[url]);
    const icons = await findSiteIcons(Object.keys(bodies).map((url) => source(new URL(url).hostname)), { owner: OWNER, deps: w.deps });
    assert.equal(icons.size, 0);
    assert.equal(w.asked.length, 4);
    assert.equal(w.storage.uploads.length, 0);
});

test('an icon over the size cap is left out, announced or streamed', async () => {
    const big = Buffer.concat([PNG_HEAD, Buffer.alloc(5000)]);
    const w = world((url) => (url.includes('announced') ? answer(big, { length: big.length }) : url.includes('streamed') ? answer(big, { chunks: 5 }) : answer(PNG_HEAD)));
    await withEnv({ WEB_SEARCH_SITE_ICON_MAX_BYTES: '2048' }, async () => {
        const icons = await findSiteIcons([source('announced.example'), source('streamed.example'), source('small.example')], { owner: OWNER, deps: w.deps });
        assert.deepEqual([...icons.keys()], ['small.example']);
    });
    assert.equal(w.storage.uploads.length, 1);
});

test('everything within the time budget: a site that does not answer costs only its own icon, and is asked again next time', async () => {
    const w = world((url, init) => (url.includes('slow') ? stalled(init) : answer(ICO)));
    await withEnv({ WEB_SEARCH_SITE_ICONS_MS: '80' }, async () => {
        const started = Date.now();
        const icons = await findSiteIcons([source('slow.example'), source('fast.example')], { owner: OWNER, deps: w.deps });
        assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
        assert.deepEqual([...icons.keys()], ['fast.example']);
        // 80 ms says nothing about the slow site: once its request has ended it is asked again, not remembered as
        // having no icon.
        while (w.deps.memo.inFlight.size) await new Promise((resolve) => setTimeout(resolve, 5));
        await findSiteIcons([source('slow.example')], { owner: OWNER, deps: w.deps });
    });
    assert.equal(w.urls().filter((u) => u.includes('slow')).length, 2);
});

test('remembered: a kept icon is used again for its member without a fetch, and another member gets a copy of their own', async () => {
    const w = world(() => answer(ICO));
    const first = await findSiteIcons([source('a.example')], { owner: OWNER, deps: w.deps });
    const again = await findSiteIcons([source('a.example', '/other')], { owner: OWNER, deps: w.deps });
    assert.deepEqual([...again], [...first]);
    assert.equal(w.asked.length, 1);
    const other = await findSiteIcons([source('a.example')], { owner: { userId: 'u2' }, deps: w.deps });
    assert.match(other.get('a.example'), /^\/api\/storage\/file\/users\/u2\/images\/web-icon-/);
    assert.equal(w.asked.length, 2);
    w.clock.t += 25 * 60 * 60 * 1000;
    await findSiteIcons([source('a.example')], { owner: OWNER, deps: w.deps });
    assert.equal(w.asked.length, 3, 'asked again after a day');
});

test('remembered: a site without an icon is left alone for hours, an unreachable one for minutes, for every member', async () => {
    const w = world((url) => {
        if (url.includes('down')) throw new Error('connect ECONNREFUSED');
        return answer(HTML);
    });
    const sources = [source('none.example'), source('down.example')];
    assert.equal((await findSiteIcons(sources, { owner: OWNER, deps: w.deps })).size, 0);
    assert.equal(w.asked.length, 2);
    await findSiteIcons(sources, { owner: { userId: 'u2' }, deps: w.deps });
    assert.equal(w.asked.length, 2, 'not asked again');
    w.clock.t += 11 * 60 * 1000;
    await findSiteIcons(sources, { owner: OWNER, deps: w.deps });
    assert.deepEqual(w.urls().slice(2), ['https://down.example/favicon.ico']);
    w.clock.t += 6 * 60 * 60 * 1000;
    await findSiteIcons(sources, { owner: OWNER, deps: w.deps });
    assert.deepEqual(w.urls().slice(3).sort(), ['https://down.example/favicon.ico', 'https://none.example/favicon.ico']);
    // A page that now declares an icon is a new address: asked, although the default one is known to be missing.
    const declared = new Map([['none.example', 'https://none.example/new.png']]);
    await findSiteIcons([source('none.example')], { owner: OWNER, declared, deps: w.deps });
    assert.equal(w.urls().pop(), 'https://none.example/new.png');
});

test('remembered: an HTTP error answer (a passing server error too) only for minutes', async () => {
    const w = world(() => answer(HTML, { status: 503 }));
    const sources = [source('busy.example')];
    assert.equal((await findSiteIcons(sources, { owner: OWNER, deps: w.deps })).size, 0);
    await findSiteIcons(sources, { owner: OWNER, deps: w.deps });
    assert.equal(w.asked.length, 1, 'not asked again at once');
    w.clock.t += 11 * 60 * 1000;
    await findSiteIcons(sources, { owner: OWNER, deps: w.deps });
    assert.equal(w.asked.length, 2, 'asked again after the short memo');
});

test('two searches that share a site ask it once', async () => {
    const w = world(() => answer(ICO));
    const [a, b] = await Promise.all([
        findSiteIcons([source('a.example')], { owner: OWNER, deps: w.deps }),
        findSiteIcons([source('a.example', '/two')], { owner: OWNER, deps: w.deps }),
    ]);
    assert.equal(w.asked.length, 1);
    assert.equal(a.get('a.example'), b.get('a.example'));
});

test('no member, a guest, an incognito turn, no object storage, the switch off or no source: nothing is asked or kept', async () => {
    for (const owner of [null, { userId: '' }, { userId: 'u1', incognito: true }, { userId: 'guest_ab12cd34' }]) {
        const w = world(() => answer(ICO));
        assert.equal(findSiteIcons([source('a.example')], { owner, deps: w.deps }), null);
        assert.equal(w.asked.length, 0);
    }
    const offline = world(() => answer(ICO), { available: false });
    assert.equal(findSiteIcons([source('a.example')], { owner: OWNER, deps: offline.deps }), null);
    const w = world(() => answer(ICO));
    await withEnv({ WEB_SEARCH_SITE_ICONS: '0' }, () => {
        assert.equal(siteIconsOn(), false);
        assert.equal(findSiteIcons([source('a.example')], { owner: OWNER, deps: w.deps }), null);
    });
    assert.equal(findSiteIcons([], { owner: OWNER, deps: w.deps }), null);
    assert.equal(findSiteIcons([{ url: 'not an address', host: 'x' }, { url: 'https://nohost.example/', host: '' }], { owner: OWNER, deps: w.deps }), null);
    assert.equal(w.asked.length + offline.asked.length, 0);
});

test('bounded per search: a number of sites, and a few requests at a time', async () => {
    let open = 0;
    let most = 0;
    const w = world(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 5));
        open -= 1;
        return answer(ICO);
    });
    const sources = Array.from({ length: 20 }, (_, i) => source(`s${i}.example`));
    assert.equal((await findSiteIcons(sources, { owner: OWNER, deps: w.deps })).size, 12);
    assert.ok(most > 1 && most <= 6, `at most six at a time, saw ${most}`);
    await withEnv({ WEB_SEARCH_SITE_ICONS_PER_SEARCH: '2' }, async () => {
        const few = world(() => answer(ICO));
        assert.deepEqual([...(await findSiteIcons(sources, { owner: OWNER, deps: few.deps })).keys()], ['s0.example', 's1.example']);
        assert.equal(few.asked.length, 2);
    });
});

test('the request says what is accepted and a neutral user agent: no cookie, no referrer, nothing of the member', async () => {
    const w = world(() => answer(ICO));
    await findSiteIcons([{ url: 'https://shop.example:8443/p?session=abc#top', host: 'shop.example' }, { url: 'http://old.example/p', host: 'old.example' }], { owner: OWNER, deps: w.deps });
    assert.deepEqual(w.urls().sort(), ['https://old.example/favicon.ico', 'https://shop.example:8443/favicon.ico']);
    for (const { init } of w.asked) {
        assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'User-Agent']);
        assert.equal(init.headers['User-Agent'], 'Mozilla/5.0 (compatible; ImageFetch/1.0)');
        assert.equal(init.method, 'GET');
        assert.equal(init.redirect, 'follow');
        assert.ok(init.signal instanceof AbortSignal);
        assert.ok(!JSON.stringify(init.headers).includes('u1'));
    }
});

test('a private or internal address, as a site or as a declared icon, is refused by the real SSRF guard', async () => {
    const storage = fakeStorage();
    const declared = new Map([['localhost', 'https://169.254.169.254/latest/meta-data/icon.png']]);
    const sources = [{ url: 'https://127.0.0.1/admin', host: '127.0.0.1' }, { url: 'https://localhost/x', host: 'localhost' }, { url: 'https://10.0.0.8/', host: '10.0.0.8' }];
    const icons = await findSiteIcons(sources, { owner: OWNER, declared, deps: { storage, memo: createIconMemo() } });
    assert.equal(icons.size, 0);
    assert.equal(storage.uploads.length, 0);
});

test('the tunables: defaults, and 0 for no cap of its own', async () => {
    await withEnv({ WEB_SEARCH_SITE_ICONS: '', WEB_SEARCH_SITE_ICONS_PER_SEARCH: '', WEB_SEARCH_SITE_ICON_MAX_BYTES: '', WEB_SEARCH_SITE_ICONS_MS: '' }, () => {
        assert.deepEqual([siteIconsOn(), siteIconsPerSearch(), siteIconMaxBytes(), siteIconsMs()], [true, 12, 200 * 1024, 3000]);
    });
    await withEnv({ WEB_SEARCH_SITE_ICONS_PER_SEARCH: '0', WEB_SEARCH_SITE_ICONS_MS: '0', OUTBOUND_HTTP_TIMEOUT_MS: '30000' }, () => {
        assert.equal(siteIconsPerSearch(), Number.MAX_SAFE_INTEGER);
        assert.equal(siteIconsMs(), 30000);
    });
});
