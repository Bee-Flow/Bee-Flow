// @typecheck strict
'use strict';

const { buildServerScope, resolveBinding } = require('./shared');
const { viewerAttributesOf } = require('../viewerAttributes.mts');
const { redeemEach, newReport } = require('../aiDocumentRead.mts');

/** @typedef {Record<string, any>} Obj */
/** @typedef {{id:string, userId:string, organizationId?:string|null}} App */
/** @param {App} app @param {Obj} ctx */
function fileViewer(app, ctx) {
    return { ...viewerAttributesOf(ctx.viewer), id: ctx.viewerId ?? null, role: ctx.role ?? null, organizationId: app.organizationId || null };
}

/**
 * Redeem any pending mailbox pointers so the extractor sees ordinary files.
 *
 * Runs under the STEP's viewer, so the same "you must be able to read the row"
 * rule applies here as when a person clicks the attachment — an action is not a
 * way around your own access.
 * @param {App} app @param {Obj} model @param {Obj[]} descriptors @param {Obj} ctx
 * @param {import('../aiDocumentRead.mts').DocReport} [report]
 */
async function redeemPendingDescriptors(app, model, descriptors, ctx, report = newReport(true)) {
    const viewer = fileViewer(app, ctx);
    // Per file: one that cannot be redeemed is a note in `report`, not a failed step.
    // `asText`: an xml file or a forwarded mail is handed over as text, never stored.
    return redeemEach(descriptors, async (d) => {
        if (d.kind !== 'mailbox_attachment' || d.fileId) return d;
        // Redeeming a pending pointer may contact a mailbox and persist the file.
        if (ctx.modelPreview === true) throw Object.assign(new Error('Preview requires a stored file.'), { status: 400 });
        const { materializeAttachment } = require('../mailboxAttachments');
        return materializeAttachment(app, model, { attachmentId: /** @type {string} */ (d.attachmentId), viewer, asText: !report.strict });
    }, report);
}

/** @param {App} app @param {Obj} model @param {Obj[]} files @param {Obj} ctx */
async function loadStepPdf(app, model, files, ctx) {
    const runtime = require('../aiRuntime');
    const viewer = fileViewer(app, ctx);
    if (!viewer.id) throw Object.assign(new Error('Page reads require a signed-in viewer.'), { status: 403 });
    // Redeem only the selected attachment, after validating cardinality.
    // Preview must never fetch mail. The stored descriptor still has to pass
    // loadAttachment's viewer and scan checks on every plan and every range.
    const selected = files.length === 1 && files[0]?.kind === 'mailbox_attachment'
        ? await redeemPendingDescriptors(app, model, files, ctx) : files;
    const file = require('../aiPdfPages.mts').onlyStoredPdf(selected);
    return { file, att: await runtime.loadAttachment(app, file, { viewer, model }) };
}

/**
 * @param {App} app @param {Obj} model @param {Obj} step @param {Obj} ctx
 * @param {{ descriptors: Obj[], aiModel: Obj, report: import('../aiDocumentRead.mts').DocReport }} files
 */
async function readStepFiles(app, model, step, ctx, { descriptors, aiModel, report }) {
    if (step.pdfRange !== undefined) {
        if (!report.sources || step.writeTo || step.sourceBatches) throw Object.assign(new Error('Use sourceReport, check the page receipt, then write separately.'), { status: 400 });
        const range = resolveBinding(step.pdfRange, ctx, buildServerScope(ctx));
        const { file, att } = await loadStepPdf(app, model, descriptors, ctx);
        report.total = 1;
        const runtime = require('../aiRuntime');
        return require('../aiPdfPages.mts').readPdfWindow(file, att, range, report, {
            vision: aiModel.supportsVision, mode: step.documentMode, maxChars: runtime.MAX_DOC_CHARS, maxBytes: runtime.MAX_TOTAL_DOC_BYTES,
        });
    }
    if (!descriptors.length) return [];
    const files = await redeemPendingDescriptors(app, model, descriptors, ctx, report);
    return require('../aiRuntime').extractDocuments(app, files, {
        modelSupportsVision: aiModel.supportsVision,
        nativeDocuments: aiModel.supportsNativeDocuments,
        documentMode: step.documentMode,
        photoDetails: step.photoDetails,
        viewer: fileViewer(app, ctx),
        model,
        report,
    });
}

module.exports = { loadStepPdf, readStepFiles, redeemPendingDescriptors };
