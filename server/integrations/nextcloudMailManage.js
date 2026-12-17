// @typecheck strict
/**
 * @typedef {import('./nextcloudClient.types').NcAuth} Context
 * @typedef {{ messageId: number, destMailboxId: number }} Move
 * @typedef {{ mailboxId?: number, accountId?: number, name?: string, action: string, confirm?: boolean }} Folder
 * @typedef {{ accountId: number, draftId?: number, body: string, subject: string, to?: string }} Draft
 * @typedef {{ action: string, tagId?: number, accountId?: number, color?: string, displayName?: string, confirm?: boolean }} Tag
 */
const { api, baseHeaders, mailError, readJsonSafe, isMailId } = require('./nextcloudMailShapes');
const { mailDraftBody } = require('./nextcloudMailActions');

/** @param {Context} ctx @param {string} method @param {string} path @param {unknown} body */
async function request(ctx, method, path, body, what = 'operation') {
    const res = await ctx.fetch(api(ctx.baseUrl, path), {
        method, headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!res.ok) return mailError(res, ctx.authError, what);
    const data = await readJsonSafe(res);
    if (data?.error || data?.status === 'fail' || (typeof data === 'string' && data.trim().startsWith('<'))) {
        return { error: 'Unexpected Mail response. Verify the result before retrying.' };
    }
    return { success: true, data: data?.data ?? data };
}

/** @param {Move} args @param {Context} ctx */
async function moveMail({ messageId, destMailboxId }, ctx) {
    if (!isMailId(messageId) || !isMailId(destMailboxId)) return { error: 'messageId and destMailboxId are required' };
    const result = await request(ctx, 'POST', `/messages/${messageId}/move`, { destFolderId: Number(destMailboxId) }, 'move');
    return 'error' in result ? result : { success: true, messageId, destMailboxId };
}

/** @param {Folder} args @param {Context} ctx */
async function folder({ action, mailboxId, accountId, name, confirm }, ctx) {
    if (action === 'delete' && isMailId(mailboxId) && confirm === true) {
        return request(ctx, 'DELETE', `/mailboxes/${mailboxId}`, undefined);
    }
    if (!name?.trim()) return { error: 'Provide the full mailbox name or confirm deletion.' };
    if (action === 'create' && isMailId(accountId)) return request(ctx, 'POST', '/mailboxes', { accountId, name });
    if (['rename', 'move'].includes(action) && isMailId(mailboxId)) {
        return request(ctx, 'PATCH', `/mailboxes/${mailboxId}`, { name });
    }
    return { error: 'Invalid mailbox action or id.' };
}

/** @param {Draft} args @param {Context} ctx */
async function draft(args, ctx) {
    const { accountId, draftId, body, subject } = args;
    if (!isMailId(accountId) || typeof body !== 'string' || typeof subject !== 'string') return { error: 'Provide accountId, subject and body.' };
    if (draftId != null && !isMailId(draftId)) return { error: 'Invalid draftId.' };
    const result = await request(ctx, draftId ? 'PUT' : 'POST', draftId ? `/drafts/${draftId}` : '/drafts',
        mailDraftBody({ ...args, to: args.to || '' }), 'save draft');
    if ('error' in result) return result;
    return isMailId(result.data?.id) ? { success: true, draftId: result.data.id } : { error: 'Missing saved draft id.' };
}

/** @param {{ messageId: number, action: string, imapLabel: string }} args @param {Context} ctx */
async function label({ messageId, imapLabel, action }, ctx) {
    if (!isMailId(messageId) || !imapLabel || ['.', '..'].includes(imapLabel) || !['add', 'remove'].includes(action)) {
        return { error: 'Provide messageId, imapLabel and add or remove.' };
    }
    return request(ctx, action === 'add' ? 'PUT' : 'DELETE', `/messages/${messageId}/tags/${encodeURIComponent(imapLabel)}`, undefined);
}

/** @param {Tag} args @param {Context} ctx */
async function tag({ action, accountId, tagId, displayName, color, confirm }, ctx) {
    if (action === 'delete' && isMailId(accountId) && isMailId(tagId) && confirm === true) {
        return request(ctx, 'DELETE', `/tags/${accountId}/delete/${tagId}`, undefined);
    }
    if (!displayName || !color) return { error: 'Provide displayName and color or confirm deletion.' };
    if (action === 'create') return request(ctx, 'POST', '/tags', { displayName, color });
    if (action === 'update' && isMailId(tagId)) return request(ctx, 'PUT', `/tags/${tagId}`, { displayName, color });
    return { error: 'Invalid tag action or id.' };
}

/** @param {{ accountId: number, script?: string, confirm?: boolean }} args @param {Context} ctx */
async function sieve({ accountId, script, confirm }, ctx) {
    if (!isMailId(accountId)) return { error: 'Invalid accountId.' };
    const path = `/sieve/active/${accountId}`;
    if (script === undefined) return request(ctx, 'GET', path, undefined);
    if (typeof script !== 'string' || confirm !== true) return { error: 'Confirm replacement of the active Sieve script.' };
    return request(ctx, 'PUT', path, { script });
}

/** @param {{ messageId: number, targetPath: string }} args @param {Context} ctx */
async function copy({ messageId, targetPath }, ctx) {
    if (!isMailId(messageId) || !targetPath) return { error: 'Provide messageId and Files targetPath.' };
    return request(ctx, 'POST', `/messages/${messageId}/file`, { targetPath });
}

module.exports = { request, moveMail, folder, draft, label, tag, sieve, copy };
