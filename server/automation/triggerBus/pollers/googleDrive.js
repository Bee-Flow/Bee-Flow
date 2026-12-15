// @typecheck
'use strict';

const log = require('../../../telemetry/log');

const NEW_WINDOW_MS = 24 * 60 * 60_000;
const MAX_PAGES = 5;
// A small hot cache avoids encrypting and submitting routine edits. The
// transaction recording first arrivals covers edits after cache eviction.
const MAX_FIRED = 200;

/**
 * Before the creation anchor was added, the position was either a page
 * token or {p, fired}. Keep both readable until the next bootstrap.
 * @param {string} raw
 * @returns {{ pageToken: string, anchor: number, fired: Record<string, number> }}
 */
function parseCursor(raw) {
    if (!raw.startsWith('{')) return { pageToken: raw, anchor: 0, fired: {} };
    const cursor = JSON.parse(raw);
    if (typeof cursor?.p !== 'string' || !cursor.p) throw new Error('Invalid Drive cursor');
    const anchor = Number.isSafeInteger(cursor.a) && cursor.a > 0 ? cursor.a : 0;
    return { pageToken: cursor.p, anchor, fired: { ...(cursor.fired || {}) } };
}

/** @param {ReturnType<typeof parseCursor>} cursor */
function formatCursor({ pageToken, fired, anchor }) {
    const keepAfter = Date.now() - NEW_WINDOW_MS - 60 * 60_000;
    const live = Object.entries(fired).filter(([, created]) => created >= keepAfter);
    live.sort((a, b) => b[1] - a[1]);
    if (!live.length && !anchor) return pageToken;
    return JSON.stringify({ p: pageToken, a: anchor || undefined, fired: Object.fromEntries(live.slice(0, MAX_FIRED)) });
}

function fileEvent(id, file) {
    return {
        fileId: id,
        name: file.name || '',
        mimeType: file.mimeType || '',
        parents: file.parents || [],
        createdTime: file.createdTime,
        owners: file.owners || [],
        webViewLink: file.webViewLink || null,
    };
}

function collectPage(data, latest) {
    if (!data || (data.changes != null && !Array.isArray(data.changes))) throw new Error('Incomplete Drive page');
    for (const change of data.changes || []) {
        const id = change.file?.id || change.fileId;
        if (typeof id === 'string' && id) latest.set(id, change);
    }
}

async function driveChanges(drive, initial) {
    const seen = new Set();
    const latest = new Map();
    let pageToken = initial;
    for (let page = 0; page < MAX_PAGES; page++) {
        seen.add(pageToken);
        const { data } = await drive.changes.list({
            pageToken,
            includeRemoved: false,
            spaces: 'drive',
            fields: 'changes(time,removed,fileId,file(id,name,mimeType,parents,createdTime,modifiedTime,owners(emailAddress,me),webViewLink,trashed)),newStartPageToken,nextPageToken',
            pageSize: 100,
        });
        collectPage(data, latest);
        pageToken = data.nextPageToken || data.newStartPageToken;
        if (typeof pageToken !== 'string' || !pageToken) throw new Error('Missing Drive continuation');
        if (seen.has(pageToken) && (latest.size || data.nextPageToken)) throw new Error('Repeated Drive continuation');
        if (!data.nextPageToken) break;
    }
    return { pageToken, latest };
}

/** @param {ReturnType<typeof parseCursor>} cursor */
function newFiles(cursor, changes) {
    const events = [];
    for (const [id, change] of changes) {
        const f = change.file;
        if (!f || change.removed || f.trashed || Object.hasOwn(cursor.fired, id)) continue;
        const created = Date.parse(f.createdTime || '');
        const changed = Date.parse(change.time || '') || Date.now();
        if (!Number.isFinite(created) || created < cursor.anchor || changed - created > NEW_WINDOW_MS) continue;
        cursor.fired[id] = created;
        events.push(fileEvent(id, f));
    }
    return events;
}

/** @param {Pick<import('./gmail').PollerCtx, 'store' | 'googleClient'>} ctx */
function createGoogleDrivePollers(ctx) {
    return {
        'file.new': async (sub, session) => {
            const { createGoogleApiClient } = ctx.googleClient();
            const drive = await createGoogleApiClient(session, { api: 'drive', version: 'v3' });
            if (!sub.lastCursor) {
                const anchor = Date.now();
                const { data } = await drive.changes.getStartPageToken();
                if (!data?.startPageToken) throw new Error('Missing Drive page token');
                const lastCursor = formatCursor({ pageToken: String(data.startPageToken), anchor, fired: {} });
                await ctx.store().updateSubscription(sub.id, { lastCursor });
                return [];
            }
            const cursor = parseCursor(String(sub.lastCursor));
            let batch;
            try {
                batch = await driveChanges(drive, cursor.pageToken);
            } catch (err) {
                const code = err?.code || err?.response?.status;
                if (code !== 404 && code !== 410) throw err;
                log.warn(`[TriggerBus] drive cursor stale for sub ${sub.id} — clearing.`);
                await ctx.store().updateSubscription(sub.id, { lastCursor: null });
                return [];
            }
            cursor.pageToken = batch.pageToken;
            const events = newFiles(cursor, batch.latest);
            const lastCursor = formatCursor(cursor);
            if (lastCursor !== sub.lastCursor) await ctx.store().updateSubscription(sub.id, { lastCursor });
            return events;
        },
    };
}

module.exports = { createGoogleDrivePollers };
