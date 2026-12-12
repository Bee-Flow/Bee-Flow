'use strict';

/**
 * The attachment pipeline the App Studio file steps (generate_file, fill_document,
 * generate_presentation) write through, stubbed the same way in each suite so the
 * three pipelines are compared like for like: the attachment ledger, the quota, the
 * blob storage, the mailbox attachment helpers and (optionally) the virus scan.
 *
 *   const { ledgerCalls, uploads, deletedBlobs, pipe } = installAttachmentPipeline({ stubScan: true });
 *   pipe.scanClean = false;   // the knobs a test flips; reset them in beforeEach
 *
 * Call it BEFORE requiring './actionExecutor': it patches require.cache.
 */

/**
 * @param {string} path module path relative to server/testUtils
 * @param {Record<string, unknown>} exports
 */
function stub(path, exports) {
    const filename = require.resolve(path);
    require.cache[filename] = ({ id: filename, filename, loaded: true, exports });
}

/**
 * @param {{ stubScan?: boolean }} [opts] stubScan: replace middleware/uploadGuard (default: keep the real one)
 */
function installAttachmentPipeline(opts = {}) {
    const ledgerCalls = { addAttachment: ([]), setAttachmentScan: ([]) };
    const uploads = ([]);
    const deletedBlobs = ([]);
    const pipe = { addAttachmentThrows: (null), attachmentQuotaThrows: (null), storageAvailable: true, scanClean: true };

    stub('../stores/studioAppDataStore', {
        bumpDataVersion: async () => 1,
        bumpRowCount: async () => ({}),
        getRowCounts: async () => ({}),
        getMemberRole: async () => null,
        getAttachment: async () => null,
        addAttachment: async (appId, ownerId, row) => {
            if (pipe.addAttachmentThrows) throw pipe.addAttachmentThrows;
            ledgerCalls.addAttachment.push({ appId, ownerId, row });
            return { id: 'led-1' };
        },
        setAttachmentScan: async (id, appId, ownerId, patch) => { ledgerCalls.setAttachmentScan.push({ id, patch }); return { id }; },
    });
    // actionExecutor destructures assertRowQuota/assertDbByteQuota at load, so the
    // stub carries the whole quota surface; only the attachment one is controllable.
    stub('../appStudio/studioAppQuota', {
        assertRowQuota: async () => {},
        assertDbByteQuota: async () => {},
        assertAttachmentQuota: async () => { if (pipe.attachmentQuotaThrows) throw pipe.attachmentQuotaThrows; },
    });
    stub('../stores/storageStore', {
        isAvailable: () => pipe.storageAvailable,
        uploadFile: async (key, buffer, contentType) => { uploads.push({ key, buffer, contentType }); },
        deleteFile: async (key) => { deletedBlobs.push(key); },
        buildStudioAppAttachmentKey: (o, a, s) => `studio-apps/${o}/${a}/attachments/${s}`,
    });
    stub('../appStudio/mailboxAttachments', {
        assertAttachmentTotalBytes: async () => {},
        materializeAttachment: async () => { throw new Error('not used in these tests'); },
    });
    if (opts.stubScan) {
        stub('../middleware/uploadGuard', {
            scanBuffer: async () => ({ clean: pipe.scanClean }),
            EICAR: 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
        });
    }
    return { ledgerCalls, uploads, deletedBlobs, pipe };
}

module.exports = { installAttachmentPipeline };
