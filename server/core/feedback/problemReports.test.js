'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { submitReport, listReports, reportConversation, setReportStatus, reportContext } = require('./problemReports.mts');

function fakeDeps() {
    const rows = new Map();
    const notes = [];
    const sealed = [];
    return {
        rows, notes, sealed,
        deps: {
            appVersion: 'abc123',
            store: {
                async create(p) { rows.set(p.id, { ...p, status: 'new', userName: 'Mia', hasSnapshot: !!p.snapshot }); return { id: p.id }; },
                async listForOrg(orgId) { return [...rows.values()].filter(r => r.organizationId === orgId); },
                async getForOrg(orgId, id) { const r = rows.get(id); return r && r.organizationId === orgId ? { ...r } : null; },
                async setStatus(orgId, id, status) { const r = rows.get(id); if (!r || r.organizationId !== orgId) return null; r.status = status; return r; },
                async orgAdminIds() { return ['admin-1', 'member-1']; },
            },
            timings: { async summary() { return { days: 7 }; } },
            seal: async (text, owner, aad) => { if (text === null) return null; sealed.push({ text, owner, aad }); return `sealed:${aad}:${text}`; },
            open: async (stored, owner, aad) => (typeof stored === 'string' && stored.startsWith(`sealed:${aad}:`) ? stored.slice(`sealed:${aad}:`.length) : null),
            notify: async (n) => { notes.push(n); },
        },
    };
}

test('a report is sealed, stored for the organisation, and its administrators are told (not the reporter)', async () => {
    const f = fakeDeps();
    const { id } = await submitReport({ orgId: 'org-a', userId: 'member-1', input: {
        comment: 'The answer never came', conversationId: 'c1',
        conversation: [{ role: 'user', content: 'Hello Jan', extra: 'dropped' }],
        correlationIds: ['752dbaea-1', '752dbaea-1'], screen: '/app/chat/c1', timings: [{ stage: 'privacy_scan', ms: 812.4 }],
    } }, f.deps);
    const row = f.rows.get(id);
    assert.equal(row.comment, `sealed:bfreport:v1:${id}:comment:The answer never came`);
    assert.ok(row.snapshot.startsWith(`sealed:bfreport:v1:${id}:snapshot:`));
    assert.ok(!row.snapshot.includes('dropped'));
    assert.deepEqual(row.context.references, ['752dbaea-1']);
    assert.deepEqual(row.context.timings, [{ stage: 'privacy_scan', ms: 812 }]);
    assert.equal(row.context.appVersion, 'abc123');
    assert.deepEqual(f.notes.map(n => n.userId), ['admin-1']);
    assert.equal(f.notes[0].link, '/app/admin/organisation/reports');
});

test('the context is an allow-list: unknown fields never reach the row', () => {
    const ctx = reportContext({ comment: 'x', email: 'jan@example.nl', screen: '/app' }, 'v1');
    assert.deepEqual(Object.keys(ctx).sort(), ['agentId', 'agentName', 'appVersion', 'model', 'references', 'screen', 'timings']);
});

test('an administrator reads the description and the attached conversation of their own organisation only', async () => {
    const f = fakeDeps();
    const { id } = await submitReport({ orgId: 'org-a', userId: 'member-1', input: { comment: 'Broken', conversation: [{ role: 'user', content: 'Hi' }] } }, f.deps);
    const { reports } = await listReports('org-a', undefined, f.deps);
    assert.equal(reports[0].comment, 'Broken');
    assert.deepEqual(await reportConversation('org-a', id, f.deps), [{ role: 'user', content: 'Hi', timestamp: null }]);
    assert.equal(await reportConversation('org-b', id, f.deps), null);
    assert.deepEqual((await listReports('org-b', undefined, f.deps)).reports, []);
});

test('the member hears once when their report is solved', async () => {
    const f = fakeDeps();
    const { id } = await submitReport({ orgId: 'org-a', userId: 'member-1', input: { comment: 'Broken' } }, f.deps);
    f.notes.length = 0;
    await setReportStatus('org-a', id, 'looking', f.deps);
    await setReportStatus('org-a', id, 'solved', f.deps);
    await setReportStatus('org-a', id, 'solved', f.deps);
    assert.deepEqual(f.notes.map(n => n.userId), ['member-1']);
    assert.equal(await setReportStatus('org-b', id, 'solved', f.deps), null);
});
