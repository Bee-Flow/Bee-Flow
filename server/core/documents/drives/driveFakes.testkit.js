/**
 * Fakes for the live folder view (this folder): an in-memory connection store, a policy, groups, and one
 * fake Nextcloud and one fake OneDrive whose answers depend on WHOSE credential asks, so a test can prove that a
 * person sees only what their own drive account returns.
 *
 *   const w = driveWorld();
 *   w.nc.tree('ann', { '/Clients': { folder: true }, '/Clients/a.pdf': { bytes: PDF } });
 *   w.od.item('ann', { id: 'f1', name: 'Plans', folder: true, parentId: 'root-ann' });
 *   const deps = w.deps;   // a DriveDeps for the core functions
 *
 * Every drive call is recorded in `w.calls` with the person it ran as (`as`).
 */

'use strict';

const OFF = () => ({ enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] });
const GRAPH = 'https://graph.microsoft.com/v1.0';

function notFound() { return Object.assign(new Error('not found'), { code: 'spreadsheet_not_found' }); }

function makeStore() {
    /** @type {Map<string, Record<string, unknown>>} */
    const rows = new Map();
    const mine = (r, id, userId, orgId) => r && r.id === id && r.userId === userId && r.organizationId === orgId;
    return {
        rows,
        async create(row, { maxPerUser, maxPerOrg }) {
            const keyOf = (r) => (r.provider === 'nextcloud' ? r.target.path : `${r.target.driveId}|${r.target.itemId}`);
            const dup = [...rows.values()].find((r) => r.userId === row.userId && r.provider === row.provider && keyOf(r) === keyOf(row) && r.organizationId === row.organizationId);
            if (dup) return { duplicate: { ...dup } };
            const userCount = [...rows.values()].filter((r) => r.userId === row.userId && r.organizationId === row.organizationId).length;
            if (maxPerUser > 0 && userCount >= maxPerUser) return { refused: 'user_cap' };
            const orgCount = [...rows.values()].filter((r) => r.organizationId === row.organizationId).length;
            if (maxPerOrg > 0 && orgCount >= maxPerOrg) return { refused: 'org_cap' };
            const stored = { ...row, locked: false, createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z' };
            rows.set(row.id, stored);
            return { created: { ...stored } };
        },
        async getForUser(id, userId, orgId) { const r = rows.get(id); return mine(r, id, userId, orgId) ? { ...r } : null; },
        async listForUser(userId, orgId) { return [...rows.values()].filter((r) => r.userId === userId && r.organizationId === orgId).map((r) => ({ ...r })); },
        async update(id, userId, orgId, patch) {
            const r = rows.get(id);
            if (!mine(r, id, userId, orgId)) return null;
            if (patch.label !== undefined) r.label = patch.label;
            if (patch.access !== undefined) r.access = patch.access;
            return { ...r };
        },
        async remove(id, userId, orgId) { const r = rows.get(id); if (!mine(r, id, userId, orgId)) return null; rows.delete(id); return { ...r }; },
        async removeForOrgProvider(orgId, provider) {
            let n = 0;
            for (const [k, r] of rows) if (r.organizationId === orgId && r.provider === provider) { rows.delete(k); n++; }
            return n;
        },
        async removeForLocations(orgId, provider, ids) {
            let n = 0;
            for (const [k, r] of rows) if (r.organizationId === orgId && r.provider === provider && r.kind === 'location' && ids.includes(r.locationId)) { rows.delete(k); n++; }
            return n;
        },
        async countByLocation(orgId, provider) {
            /** @type {Record<string, Set<string>>} */
            const sets = {};
            for (const r of rows.values()) {
                if (r.organizationId !== orgId || r.provider !== provider || r.kind !== 'location') continue;
                (sets[r.locationId] ||= new Set()).add(r.userId);
            }
            return Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, v.size]));
        },
        async countForUser(orgId, userId) { return [...rows.values()].filter((r) => r.organizationId === orgId && r.userId === userId).length; },
    };
}

function driveWorld() {
    const calls = [];
    const audits = [];
    const secrets = new Map();
    const policy = { providers: { nextcloud: OFF(), onedrive: OFF() }, updatedAt: null, updatedBy: null };
    /** @type {Map<string, Set<string>>} */
    const groups = new Map();
    const orgGroups = new Map([['org_a', new Set(['g_sales', 'g_finance'])], ['org_b', new Set(['g_other'])]]);
    const ncTrees = new Map();     // userId → Map(path → entry)
    const odItems = new Map();     // userId → Map(id → item)
    const fail = { next: null };   // an error the next drive call throws
    let writes = 0;                // bytes written over a file (a new marker each time)
    const conflict = () => Object.assign(new Error('changed'), { code: 'spreadsheet_conflict', status: 409 });
    const store = makeStore();
    /** What the preview notes were asked: ['note', orgId, entry] | ['purgeConnection', orgId, id] | ['purgeOrgProvider', orgId, provider]. */
    const previewCalls = [];

    function takeFail() {
        if (fail.next) { const e = fail.next; fail.next = null; throw e; }
    }

    // ─── Nextcloud, per person ─────────────────────────────────────────
    function ncApi(uid) {
        const tree = () => ncTrees.get(uid) || new Map();
        const refOf = (path, e) => ({
            provider: 'nextcloud_files', fileId: e.fileId || path, path, name: path.split('/').pop() || '/',
            isFolder: !!e.folder, size: e.folder ? null : (e.bytes ? e.bytes.length : e.size ?? 0), modifiedAt: '2026-12-01T09:00:00.000Z',
            etag: e.etag || `"${path}"`, marker: { etag: e.etag || `"${path}"` }, webUrl: `https://nc.example.test/f/${e.fileId || 0}`,
            format: e.format || null, ...(e.encrypted ? { encrypted: true } : {}), ...(e.mountType ? { mountType: e.mountType } : {}),
        });
        return {
            root: `https://nc.example.test/remote.php/dav/files/${uid}`,
            async statFolder(path) {
                calls.push({ as: uid, provider: 'nextcloud', verb: 'stat', path }); takeFail();
                if (path === '/') return refOf('/', { folder: true, fileId: 'root' });
                const e = tree().get(path); if (!e) throw notFound(); return refOf(path, e);
            },
            async list({ path }) {
                calls.push({ as: uid, provider: 'nextcloud', verb: 'list', path }); takeFail();
                const items = [];
                for (const [p, e] of tree()) {
                    const parent = p.slice(0, p.lastIndexOf('/')) || '/';
                    if (parent === path) items.push(refOf(p, e));
                }
                return { items, nextPageToken: null };
            },
            async probe(file) {
                calls.push({ as: uid, provider: 'nextcloud', verb: 'probe', path: file.path }); takeFail();
                const e = tree().get(file.path);
                if (!e) throw notFound();
                if (e.folder) throw Object.assign(new Error('folder'), { code: 'format_unsupported' });
                const ref = refOf(file.path, e);
                return { file: ref, size: ref.size, name: ref.name };
            },
            async download() { throw new Error('Nextcloud opens stream through the credential'); },
            async upload(file, buffer, { ifMatch }) {
                calls.push({ as: uid, provider: 'nextcloud', verb: 'upload', path: file.path, ifMatch: ifMatch && ifMatch.etag }); takeFail();
                const e = tree().get(file.path);
                if (!e) throw notFound();
                if (ifMatch && ifMatch.etag !== (e.etag || `"${file.path}"`)) throw conflict();
                e.bytes = buffer; e.etag = `"${file.path}#${++writes}"`;
                return { marker: { etag: e.etag } };
            },
        };
    }
    function ncCred(uid) {
        return {
            async fetch(url) {
                calls.push({ as: uid, provider: 'nextcloud', verb: 'get', url });
                const root = `https://nc.example.test/remote.php/dav/files/${uid}`;
                if (!url.startsWith(`${root}/`)) return new Response('', { status: 404 });
                const path = '/' + url.slice(root.length + 1).split('/').map(decodeURIComponent).join('/');
                const e = (ncTrees.get(uid) || new Map()).get(path);
                if (!e || e.folder) return new Response('', { status: 404 });
                return new Response(e.body || e.bytes || Buffer.alloc(0), { status: 200 });
            },
        };
    }

    // ─── OneDrive, per person ──────────────────────────────────────────
    function odApi(uid) {
        const items = () => odItems.get(uid) || new Map();
        const refOf = (it) => ({
            provider: 'onedrive', fileId: it.id, driveId: it.driveId, name: it.name, isFolder: !!it.folder,
            size: it.folder ? null : (it.bytes ? it.bytes.length : it.size ?? 0), modifiedAt: '2026-12-01T09:00:00.000Z',
            etag: it.eTag || `e-${it.id}`, marker: { cTag: `c-${it.id}`, eTag: it.eTag || `e-${it.id}` }, webUrl: `https://onedrive.example.test/${it.id}`,
            parentId: it.parentId || null, format: it.format || null,
        });
        return {
            async ownDriveId() { calls.push({ as: uid, provider: 'onedrive', verb: 'drive' }); takeFail(); return `d-${uid}`; },
            async probe(file) {
                calls.push({ as: uid, provider: 'onedrive', verb: 'probe', id: file.fileId }); takeFail();
                const it = items().get(file.fileId);
                if (!it || (file.driveId && it.driveId !== file.driveId)) throw notFound();
                return { file: refOf(it), size: it.size, name: it.name };
            },
            async list({ parentId, view, pageToken, pageSize }) {
                calls.push({ as: uid, provider: 'onedrive', verb: 'list', parent: parentId && typeof parentId === 'object' ? parentId.id : parentId, view, pageToken, pageSize }); takeFail();
                const all = [...items().values()].filter((it) => (view === 'shared' ? it.shared : it.parentId === (parentId && parentId.id))).map(refOf);
                const size = pageSize || 200;
                const offset = pageToken ? Number(String(pageToken).slice(`${GRAPH}/next/`.length)) : 0;
                const slice = all.slice(offset, offset + size);
                return { items: slice, nextPageToken: offset + size < all.length ? `${GRAPH}/next/${offset + size}` : null };
            },
            async download(file) {
                calls.push({ as: uid, provider: 'onedrive', verb: 'download', id: file.fileId }); takeFail();
                const it = items().get(file.fileId);
                if (!it) throw notFound();
                return { buffer: Buffer.from(it.bytes || '') };
            },
            async upload(file, buffer, { ifMatch }) {
                calls.push({ as: uid, provider: 'onedrive', verb: 'upload', id: file.fileId, ifMatch: ifMatch && ifMatch.eTag }); takeFail();
                const it = items().get(file.fileId);
                if (!it) throw notFound();
                if (ifMatch && ifMatch.eTag !== (it.eTag || `e-${it.id}`)) throw conflict();
                it.bytes = buffer; it.eTag = `e-${it.id}#${++writes}`;
                return { marker: { eTag: it.eTag } };
            },
        };
    }

    const deps = {
        store,
        getPolicy: async () => structuredClone(policy),
        policyDeps: () => ({
            configStore: {
                getSecret: async (k) => secrets.get(k) ?? null,
                setSecret: async (k, v) => {
                    secrets.set(k, v);
                    const doc = JSON.parse(v);
                    policy.providers = doc.providers; policy.updatedAt = doc.updatedAt; policy.updatedBy = doc.updatedBy;
                },
            },
            logAccessAudit: async (action, targetType, targetId, actor, oldV, newV, orgId) => { audits.push({ action, targetType, targetId, actor, oldV, newV, orgId }); },
        }),
        groupsOf: async (userId) => new Set(groups.get(userId) || []),
        orgGroupIds: async (orgId) => new Set(orgGroups.get(orgId) || []),
        orgNcInstance: async () => 'nc-instance-1',
        resolveApi: async (source, opts) => {
            calls.push({ as: source.linkedByUserId, provider: source.provider, verb: 'resolve', orgId: opts.orgId, accept: opts.accept, ncInstanceId: source.ncInstanceId || null });
            takeFail();
            if (source.provider === 'nextcloud_files') return { api: ncApi(source.linkedByUserId), cred: ncCred(source.linkedByUserId) };
            return { api: odApi(source.linkedByUserId), cred: null };
        },
        joinDavPath: (root, path) => `${root}/${path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`,
        audit: async (action, targetId, actor, values, orgId) => { audits.push({ action, targetType: 'drive_connection', targetId, actor, newV: values, orgId }); },
        newId: (() => { let n = 0; return () => `dc_${++n}`; })(),
        previews: {
            note: async (orgId, entry) => { previewCalls.push(['note', orgId, entry]); },
            purgeConnection: async (orgId, id) => { previewCalls.push(['purgeConnection', orgId, id]); return 0; },
            purgeOrgProvider: async (orgId, provider) => { previewCalls.push(['purgeOrgProvider', orgId, provider]); return 0; },
            purgeLocations: async (orgId, provider, ids) => { previewCalls.push(['purgeLocations', orgId, provider, [...ids]]); return 0; },
            sweep: async () => 0,
        },
    };

    return {
        deps, calls, audits, policy, groups, store, fail, previewCalls,
        nc: {
            /** @param {string} uid @param {Record<string, Record<string, unknown>>} entries */
            tree(uid, entries) {
                const m = ncTrees.get(uid) || new Map();
                let id = m.size + 100;
                for (const [p, e] of Object.entries(entries)) m.set(p, { fileId: String(++id), ...e });
                ncTrees.set(uid, m);
            },
        },
        od: {
            /** @param {string} uid @param {Record<string, unknown>} item */
            item(uid, item) {
                const m = odItems.get(uid) || new Map();
                m.set(item.id, { driveId: `d-${uid}`, ...item });
                odItems.set(uid, m);
            },
        },
        /** Switch a provider on with these settings. */
        allow(provider, settings) { policy.providers[provider] = { ...OFF(), enabled: true, ...settings }; },
    };
}

/** Collect an async iterable of chunks into one Buffer. */
async function collect(chunks) {
    const parts = [];
    for await (const c of chunks) parts.push(Buffer.from(c));
    return Buffer.concat(parts);
}

/** An in-memory library: just what a working copy (driveWorkingCopy.mts) asks of stores/documentStore.js libraryFiles. */
function fakeLibrary() {
    const docs = new Map();
    const copies = new Map();
    const origins = new Map();
    let n = 0;
    const own = (id, actor) => { const d = docs.get(id); return d && d.userId === actor ? d : null; };
    return {
        docs, copies,
        async findByOrigin(userId, ref) { return origins.get(`${userId}|${ref.conversationId}|${ref.line}`) ?? null; },
        async addFile(input) {
            const id = `doc_${++n}`;
            docs.set(id, { id, userId: input.userId, title: input.title, origin: input.origin, hidden: false, versions: input.versions.map((v) => ({ bytes: v.bytes, format: v.format, meta: v.meta })) });
            origins.set(`${input.userId}|${input.originRef.conversationId}|${input.originRef.line}`, id);
            return { id, userId: input.userId, name: input.title, docType: 'file' };
        },
        async markCopy(id, _owner, copyOf, { hidden }) { Object.assign(docs.get(id), { hidden, copyOf }); },
        async addVersion(id, actor, input) {
            const d = own(id, actor);
            if (!d) return { status: 'not_found' };
            // The same turn's change stored again under the newest number (libraryFileWrites.mts replaceable).
            if (input.replace && input.replace.version === d.versions.length && d.versions.length >= 2) {
                d.versions[d.versions.length - 1] = { bytes: input.bytes, format: input.format, meta: input.meta };
                return { status: 'replaced', documentId: id, version: d.versions.length };
            }
            if (d.versions.at(-1).bytes.equals(input.bytes)) return { status: 'unchanged', documentId: id, version: d.versions.length };
            d.versions.push({ bytes: input.bytes, format: input.format, meta: input.meta });
            return { status: 'written', documentId: id, version: d.versions.length };
        },
        async getFileDocument(id, actor) {
            const d = own(id, actor);
            return d ? { id, userId: d.userId, docType: 'file', name: d.title, file: { version: d.versions.length, origin: d.origin } } : null;
        },
        async readVersion(id, actor, version) {
            const d = own(id, actor);
            const n = version || (d ? d.versions.length : 0);
            const v = d ? d.versions[n - 1] : null;
            return v ? { bytes: v.bytes, format: v.format, version: n, documentId: id } : null;
        },
        async driveCopyOf(id) { return copies.get(id) ?? null; },
        async saveDriveCopy(state) { copies.set(state.documentId, { ...state }); },
    };
}

module.exports = { driveWorld, collect, fakeLibrary };
