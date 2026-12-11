// @typecheck strict
'use strict';
/**
 * A chat in a box for the tests of office_inspect / office_edit (integrations/officeFileTools.mts):
 * an in-memory storage under the real key layout, the real engine handlers run on this thread,
 * and a conversation whose files are built from sidecars and cards the way the chat stores them.
 *
 *   const kit = officeKit();
 *   const upload = kit.upload('report.docx', bytes);           // a kept original, as a sidecar
 *   const turn = kit.turn([{ role: 'user', attachments: [upload] }]);
 *   await kit.inspect(turn, { file: { name: 'report.docx' }, view: 'outline' });
 *   await kit.edit(turn, { file: { name: 'report.docx' }, operations: [...] });
 *   kit.nextTurn(turn)                                         // the next turn, with this turn's cards in its history
 */

const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');

const { collectChatFiles } = /** @type {typeof import('../core/documents/chatFiles.mts')} */ (require('../core/documents/chatFiles.mts'));
const { createOfficeTurnFiles } = /** @type {typeof import('../core/documents/officeFileVersions.mts')} */ (require('../core/documents/officeFileVersions.mts'));
const { OOXML_HANDLERS, runOoxmlJobInProcess } = /** @type {typeof import('../core/documents/ooxml/worker.mts')} */ (require('../core/documents/ooxml/worker.mts'));
const tools = /** @type {typeof import('../integrations/officeFileTools.mts')} */ (require('../integrations/officeFileTools.mts'));
const pdf = /** @type {typeof import('../core/documents/pdfMeta.mts')} */ (require('../core/documents/pdfMeta.mts'));
const exif = /** @type {typeof import('../core/media/exifFacts.mts')} */ (require('../core/media/exifFacts.mts'));

const FORMAT_OF = /** @type {Record<string, string>} */ ({ docx: 'docx', pptx: 'pptx', xlsx: 'xlsx', xlsm: 'xlsm', docm: 'docm', pptm: 'pptm', pdf: 'pdf' });

/** @param {Buffer} b */
const sha = (b) => createHash('sha256').update(b).digest('hex');

/**
 * @param {{ userId?: string, limits?: Partial<import('../integrations/officeFileTools.mts').OfficeToolDeps['limits']>, clean?: boolean }} [opts]
 */
function officeKit(opts = {}) {
    const userId = opts.userId || 'u1';
    /** @type {Map<string, Buffer>} */
    const files = new Map();
    let counter = 0;
    const storage = {
        isAvailable: () => true,
        /** @param {string} key */
        streamFile: async (key) => {
            const bytes = files.get(key);
            if (!bytes) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
            return { stream: Readable.from([bytes]), contentLength: bytes.length };
        },
        /** @param {string} key @param {Buffer} buffer */
        uploadFile: async (key, buffer) => { files.set(key, Buffer.from(buffer)); return undefined; },
        /** @param {string} key @param {Buffer} buffer */
        uploadSealedFile: async (key, buffer) => { files.set(key, Buffer.from(buffer)); return undefined; },
        /** @param {string} uid @param {string} category @param {string} name */
        buildKey: (uid, category, name) => `users/${uid}/${category}/${name}`,
        /** @param {string} key */
        buildProxyUrl: (key) => `/api/storage/file/${key}`,
    };
    /** @type {string[]} */
    const scanned = [];
    /** @type {import('../integrations/officeFileTools.mts').OfficeToolDeps} */
    const deps = {
        runJob: (request) => runOoxmlJobInProcess(request),
        hasHandler: (name) => Object.hasOwn(OOXML_HANDLERS, name),
        readPdfMetadata: (b) => pdf.readPdfMetadata(b),
        readImageFacts: (b, o) => exif.readImageFacts(b, o),
        setPdfProperties: (b, a) => pdf.setPdfProperties(b, a),
        removePdfPersonalInfo: (b) => pdf.removePdfPersonalInfo(b),
        storage,
        scan: async (b) => { scanned.push(sha(b)); return opts.clean === false ? { clean: false, signature: 'Test-Signature' } : { clean: true }; },
        limits: { maxOps: 200, maxVersions: 20, maxFileBytes: 50 * 1024 * 1024, inspectMaxChars: 40_000, inspectMaxRows: 200, ...(opts.limits || {}) },
    };

    /**
     * A kept upload of this person, as the chat's sidecar for it.
     * @param {string} name @param {Buffer} bytes @param {{ owner?: string, type?: string }} [o]
     */
    function upload(name, bytes, o = {}) {
        counter += 1;
        const key = `users/${o.owner || userId}/uploads/upload_${counter}_${name}`;
        files.set(key, Buffer.from(bytes));
        const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
        return { name, type: o.type || 'application/octet-stream', storageKey: key, url: `/api/storage/file/${key}`, format: FORMAT_OF[ext], packageHash: sha(bytes), extractedText: `[${name}]\n---\ntext\n---`, read: { state: 'read' } };
    }

    /**
     * One turn of the chat: its history (stored messages) and, optionally, this turn's own uploads.
     * @param {Array<Record<string, unknown>>} history @param {{ uploads?: unknown[], incognito?: boolean }} [o]
     */
    function turn(history, o = {}) {
        const officeFiles = createOfficeTurnFiles(() => o.uploads || []);
        /** @type {Array<Record<string, unknown>>} */
        const cards = [];
        return { userId, incognito: o.incognito === true, chatFiles: collectChatFiles(history, userId), officeFiles, history, cards };
    }

    /** @param {ReturnType<typeof turn>} t @param {Record<string, unknown>} args */
    async function edit(t, args) {
        const result = await tools.executeOfficeEdit(args, t, deps);
        if (result.file && typeof result.file === 'object') {
            const card = /** @type {Record<string, unknown>} */ (result.file);
            const at = t.cards.findIndex((c) => c.name === card.name && c.source === card.source);
            if (at >= 0) t.cards.splice(at, 1);
            t.cards.push(card);
        }
        return result;
    }

    /** @param {ReturnType<typeof turn>} t @param {Record<string, unknown>} args */
    const inspect = (t, args) => tools.executeOfficeInspect(args, t, deps);

    /** The next turn: this turn's history, its uploads as a user message and its cards as the reply's files. @param {ReturnType<typeof turn>} t */
    function nextTurn(t) {
        const uploads = /** @type {unknown[]} */ (t.officeFiles.uploads());
        const history = [...t.history, ...(uploads.length ? [{ role: 'user', attachments: uploads }] : []), { role: 'assistant', content: 'done', files: [...t.cards] }];
        return turn(history);
    }

    /** @param {unknown} card */
    const bytesOf = (card) => /** @type {Buffer} */ (files.get(/** @type {{ officeOf: { storageKey: string } }} */ (card).officeOf.storageKey));

    return { userId, files, storage, deps, scanned, upload, turn, edit, inspect, nextTurn, bytesOf };
}

module.exports = { officeKit };
