'use strict';

/**
 * What the tests of the copies a web search keeps (its pictures, the icons of its sites) share: a web that answers
 * with bytes and an in-memory object storage. No network.
 *
 *   answer(bytes, { status, length, chunks, type })   one answer: the bytes in `chunks` pieces
 *   respond(bytes, opts)                              a fetch that always gives that answer; `asked` records the calls
 *   web(route)                                        a fetch whose answer `route(url, init)` picks; `asked` likewise
 *   stalled(init)                                     an answer that never comes: it fails when the caller gives up
 *   fakeStorage({ available })                        storageStore's key and address shapes, in memory
 *   withEnv(vars, fn)                                 run `fn` with these environment variables
 */

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

function answer(bytes, { status = 200, length = null, chunks = 1, type = null } = {}) {
    const size = Math.max(1, Math.ceil(bytes.length / chunks));
    const announced = { 'content-length': length === null ? null : String(length), 'content-type': type };
    let at = 0;
    return {
        ok: status < 400, status,
        headers: { get: (h) => announced[h.toLowerCase()] ?? null },
        body: {
            cancel: async () => {},
            getReader: () => ({
                read: async () => {
                    if (at >= bytes.length) return { done: true };
                    const value = bytes.subarray(at, at + size);
                    at += size;
                    return { done: false, value };
                },
                cancel: async () => {},
            }),
        },
    };
}

/** A fetch whose answer `route(url, init)` picks (an answer, a promise of one, or a throw), recording what was asked. */
function web(route) {
    const asked = [];
    const fetchImpl = async (url, init) => {
        asked.push({ url, init });
        return route(url, init);
    };
    return { fetchImpl, asked };
}

/** A fetch answering `bytes` (in `chunks` pieces), recording what was asked. */
function respond(bytes, opts = {}) {
    return web(() => answer(bytes, opts));
}

/** A site that never answers: the request ends when its caller's time is up. */
function stalled(init) {
    return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('late'), { name: 'TimeoutError' })));
    });
}

/** An in-memory storageStore with the same key and address shapes. */
function fakeStorage({ available = true } = {}) {
    const files = new Map();
    const uploads = [];
    return {
        files, uploads,
        isAvailable: () => available,
        buildKey: (userId, category, filename) => `users/${userId}/${category}/${filename}`,
        headFile: async (key) => {
            if (!files.has(key)) throw Object.assign(new Error('Object not found'), { name: 'NoSuchKey' });
            return { contentLength: files.get(key).bytes.length };
        },
        uploadFile: async (key, bytes, contentType) => { uploads.push(key); files.set(key, { bytes, contentType }); },
        buildProxyUrl: (key) => `/api/storage/file/${key}`,
    };
}

function withEnv(vars, fn) {
    const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    return Promise.resolve().then(fn).finally(() => {
        for (const [k, v] of Object.entries(before)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
}

module.exports = { PNG_HEAD, SVG, answer, web, respond, stalled, fakeStorage, withEnv };
