// @typecheck strict
/**
 * The record of a mail run's draft and what became of it (./mailDrafts.mts).
 *
 * Run: cd server && node --test core/cowork/mailDrafts.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { fingerprintOf, mailDraftRecord, parseMailDraft, outlookDraftStatus, sentVerdict, draftTotals } = require('./mailDrafts.mts');

const DRAFT = 'Beste Ann,\n\nDank voor je bericht. We sturen de offerte morgen.\n\nGroet';

test('a run keeps its LAST saved draft: id, link, thread, figures, fingerprint; nothing of the text', () => {
    const fp = fingerprintOf(DRAFT);
    const rec = mailDraftRecord('outlook', 'team@contoso.com', [
        { kind: 'draft_saved', draftId: 'D1', webLink: 'https://o/D1', inThread: true, unverified: [], fingerprint: fp },
        { kind: 'draft_saved', draftId: 'D2', webLink: 'https://o/D2', inThread: true, unverified: ['15%'], fingerprint: fp },
    ]);
    assert.deepStrictEqual(rec, { provider: 'outlook', mailbox: 'team@contoso.com', draftId: 'D2', webLink: 'https://o/D2', inThread: true, unverified: ['15%'], fingerprint: fp, status: 'waiting', checkedAt: null });
    assert.ok(!JSON.stringify(rec).includes('offerte'), 'no text of the draft');
    assert.strictEqual(mailDraftRecord('outlook', null, [{ kind: 'reply_sent' }]), null);
    assert.strictEqual(mailDraftRecord('fax', null, [{ kind: 'draft_saved', draftId: 'D' }]), null);
    assert.deepStrictEqual(parseMailDraft(JSON.stringify(rec)), rec);
    assert.strictEqual(parseMailDraft('{nope'), null);
});

test('sent as written: the sent text starts with the draft\'s words (a signature below does not matter); else edited', () => {
    const fp = fingerprintOf(DRAFT);
    assert.strictEqual(sentVerdict(`${DRAFT}\n\n--\nAnn de Vries | Klantenservice`, fp), 'sent_unchanged');
    assert.strictEqual(sentVerdict(DRAFT.replace('morgen', 'vrijdag'), fp), 'sent_edited');
    assert.strictEqual(sentVerdict(DRAFT, null), 'sent_edited');
});

/** A Graph GET that answers by path. @param {(path: string) => any} reply */
function graph(reply) {
    /** @type {string[]} */
    const asked = [];
    const get = async (/** @type {string} */ path) => {
        asked.push(decodeURIComponent(path));
        const r = reply(decodeURIComponent(path));
        if (r && r.status) throw Object.assign(new Error('graph'), { graphStatus: r.status });
        return r;
    };
    return { get, asked };
}

const record = (/** @type {any} */ over = {}) => ({ provider: 'outlook', mailbox: null, draftId: 'D1', webLink: null, inThread: true, unverified: [], fingerprint: fingerprintOf(DRAFT), status: 'waiting', checkedAt: null, ...over });

test('still a draft: waiting', async () => {
    const g = graph(() => ({ isDraft: true }));
    assert.strictEqual(await outlookDraftStatus(g.get, record(), 'C1', '2026-11-30T10:00:00Z'), 'waiting');
});

test('gone from Drafts and in Sent Items of the conversation after the run: sent, judged by its words', async () => {
    const g = graph((p) => (p.includes('/messages/D1?') ? { status: 404 } : { value: [
        { sentDateTime: '2026-11-29T10:00:00Z', uniqueBody: { content: 'older mail' } },
        { sentDateTime: '2026-11-30T11:00:00Z', uniqueBody: { content: `${DRAFT}\n-- \nsignature` } },
    ] }));
    assert.strictEqual(await outlookDraftStatus(g.get, record(), 'C1', '2026-11-30T10:00:00Z'), 'sent_unchanged');
    assert.ok(g.asked[1].includes("/me/mailFolders('sentitems')/messages?$filter=conversationId eq 'C1'"), g.asked[1]);
});

test('a shared mailbox: its own Sent Items, then the sender\'s (where Exchange keeps it by default)', async () => {
    const g = graph((p) => {
        if (p.includes('/messages/D1?')) return { status: 404 };
        if (p.startsWith('/users/team@contoso.com/mailFolders')) return { value: [] };
        return { value: [{ sentDateTime: '2026-11-30T11:00:00Z', uniqueBody: { content: 'Iets heel anders' } }] };
    });
    assert.strictEqual(await outlookDraftStatus(g.get, record({ mailbox: 'team@contoso.com' }), 'C1', '2026-11-30T10:00:00Z'), 'sent_edited');
    assert.deepStrictEqual(g.asked.map(p => p.split('?')[0]), ['/users/team@contoso.com/messages/D1', "/users/team@contoso.com/mailFolders('sentitems')/messages", "/me/mailFolders('sentitems')/messages"]);
});

test('not a draft and not sent: gone; a refusal other than 404 is not hidden', async () => {
    assert.strictEqual(await outlookDraftStatus(graph((p) => (p.includes('/messages/D1?') ? { status: 404 } : { value: [] })).get, record(), 'C1', '2026-11-30T10:00:00Z'), 'gone');
    await assert.rejects(outlookDraftStatus(graph(() => ({ status: 401 })).get, record(), 'C1', '2026-11-30T10:00:00Z'));
});

test('the pilot counts', () => {
    assert.deepStrictEqual(draftTotals([
        { status: 'waiting', unverified: [] }, { status: 'sent_unchanged', unverified: ['1'] },
        { status: 'sent_edited', unverified: [] }, { status: 'gone', unverified: [] },
    ]), { drafts: 4, waiting: 1, sentUnchanged: 1, sentEdited: 1, gone: 1, withFiguresToCheck: 1 });
});
