/**
 * Prepare files before the record transaction. The blob store and attachment ledger
 * cannot share the record database's commit. Keep a private pending upload for each
 * file, bind it through withRecordUploads, and discard unreferenced uploads on failure.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { inTestWorld } from '../../utils/testWorld.mts';
import { isTransactionAttachment } from '../../stores/lib/studioAttachmentObject.mts';
import { attachmentsOf } from '../recordUploads.mts';
import { signedInActor } from '../visitorIdentity.mts';
import { splitFileSubmission } from '../transactionFileRules.mts';
import type { GenerateDocumentDeps, StoreInput } from './steps/generate_document.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;
type App = StoreInput['app'];
type Store = GenerateDocumentDeps['store'];
type Change = { table: { key: string }; values?: Obj; result: Obj };
type Generate = (app: App, model: unknown, step: Obj, ctx: Obj, store: Store) => ReturnType<Store>;
type Commit = (writes: Obj[], ctx: Obj, prepared: Obj) => Promise<Obj>;
type Preflight = (writes: Obj[]) => Obj | null;
const fail = (error: string, code = 'transaction_files') => ({ ok: false as const, error, code, retryable: false });

const ledger = () => nodeRequire('../../stores/studioAppDataStore') as typeof import('../../stores/studioAppDataStore.js');
const storage = () => nodeRequire('../../stores/storageStore') as typeof import('../../stores/storageStore.js');

async function generate(app: App, model: unknown, child: Obj, ctx: Obj, store: Store) {
    if (child.kind === 'generate_file') {
        return (nodeRequire('./fileStep.js').generateFileStep as Generate)(app, model, child, ctx, store);
    }
    const { runGenerateDocument } = nodeRequire('./steps/generate_document.mts') as typeof import('./steps/generate_document.mts');
    return runGenerateDocument(app, child, ctx, { store });
}

/** Register a pending ledger entry before uploading. The attachment only becomes
 * usable once the scanned bytes reached storage. No direct record binding here. */
function pendingStore(app: App, userId: string, pending: string[]): Store {
    return async ({ buffer, fileName, contentType, extra }) => {
        if (buffer.length > nodeRequire('../dataModel').DATA_LIMITS.MAX_ATTACHMENT_BYTES) {
            return fail('The generated file exceeds the attachment size limit.');
        }
        if (!storage().isAvailable()) return fail('File storage is not available.');
        await nodeRequire('../studioAppQuota').assertAttachmentQuota(app, buffer.length);
        await nodeRequire('../mailboxAttachments').assertAttachmentTotalBytes(app, buffer.length);
        const verdict = await nodeRequire('../../middleware/uploadGuard').scanBuffer(buffer);
        if (!verdict.clean) return fail('The generated file failed its malware scan.');
        const sha256 = createHash('sha256').update(buffer).digest('hex');
        const row = await ledger().addAttachment(app.id, app.userId, {
            mimeType: contentType, size: buffer.length, sha256, uploadedByUser: userId, isolatedObject: true,
        });
        pending.push(row.id);
        if (!isTransactionAttachment(row.id)) return fail('Could not reserve private storage for a generated file.');
        const key = storage().buildStudioAppAttachmentKey(app.userId, app.id, sha256, row.id);
        await storage().uploadFile(key, buffer, contentType);
        await ledger().setAttachmentScan(row.id, app.id, app.userId, { scanned: true, quarantined: false });
        return { ok: true, result: { ...extra, kind: 'studio_attachment', fileId: row.id, name: fileName, mime: contentType, size: buffer.length } };
    };
}

async function discard(app: App, model: unknown, userId: string, id: string) {
    const row = await ledger().getAttachment(id, app.id, app.userId, undefined, userId);
    if (!row?.isOwnUpload) return;
    const { discardUpload } = nodeRequire('../attachmentAccess.js') as typeof import('../attachmentAccess.js');
    if (!await discardUpload(app, row, { userId }, model)) return;
    if (row.sha256 && isTransactionAttachment(id)) {
        await storage().deleteFile(storage().buildStudioAppAttachmentKey(app.userId, app.id, row.sha256, id));
    }
}

/** Inspect the final resolved writes. A later write must not erase a file link. */
export function checkSubmissionReferences(plan: Change[], prepared: Obj = {}) {
    const targets = new Set<string>();
    const referenced = new Set(plan.flatMap(attachmentsOf));
    for (const change of plan) {
        const target = JSON.stringify([change.table.key, change.result.id]);
        if (targets.has(target)) return fail('Combine changes to the same record in one write.');
        targets.add(target);
    }
    for (const descriptor of Object.values(prepared)) {
        if (!referenced.has((descriptor as { fileId: string }).fileId)) {
            return fail('Save each generated file in a file field of a record in this transaction.', 'transaction_file_unbound');
        }
    }
    return null;
}

type Submission = { app: App; model: unknown; step: Obj; ctx: Obj; viewer: Obj };

export async function withTransactionFiles(submission: Submission, preflight: Preflight, commit: Commit): Promise<Obj> {
    const { app, model, step, ctx, viewer } = submission;
    const userId = signedInActor(app, ctx, viewer);
    if (!userId || ctx.dryRun || inTestWorld()) return fail('File preparation requires a signed-in app run.', 'transaction_file_access');
    const parts = splitFileSubmission(step);
    if (typeof parts === 'string') return fail(parts);
    const denied = preflight(parts.writes);
    if (denied) return denied;
    const pending: string[] = [];
    const prepared: Obj = {};
    const store = pendingStore(app, userId, pending);
    const scope = () => ({ ...ctx, vars: { ...(ctx.vars as Obj), ...prepared } });
    let saved = false;
    try {
        for (const child of parts.files) {
            const file = await generate(app, model, child, scope(), store);
            if (!file.ok) return file;
            prepared[child.resultVar as string] = file.result;
        }
        const result = await commit(parts.writes, scope(), prepared);
        saved = result.ok === true;
        return result;
    } finally {
        if (!saved) {
            // A concurrent bind, a surviving reference or an unconfirmed commit
            // always wins over cleanup. Never hide the original failure.
            for (const id of pending) {
                await discard(app, model, userId, id).catch((e: unknown) =>
                    nodeRequire('../../utils/bestEffort').bestEffort('appStudio/transactionFiles:discard', e));
            }
        }
    }
}
