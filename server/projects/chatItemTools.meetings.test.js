// @typecheck
'use strict';
/**
 * Project chat answers from the meeting notes filed in the project: they are
 * listed next to notebooks and documents, and read as summary, decisions,
 * questions, action items and then the transcript. Only a note filed in THIS
 * project, read as the member who asked; one still being transcribed is not
 * offered. A project that can hold meetings offers the two tools even when
 * nothing else can be made there.
 *
 * Run: cd server && node --test projects/chatItemTools.meetings.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeProjectChatTools } = require('./chatTools');

const PROJECT = { id: 'p1', name: 'Launch', organizationId: 'org1', kind: 'workspace' };
const NOTE = {
    id: 'm1', title: 'Kick-off with the client', projectId: 'p1', status: 'completed',
    summary: 'We agreed on the launch date.', decisions: ['Launch on 1 March'], questions: [], actionItems: [{ text: 'Send the plan', assignee: 'Ann' }],
    transcript: 'Ann: shall we launch in March?',
};

/** @param {{ allowed?: (kind: string) => boolean, notes?: Record<string, any> }} [over] */
function kit(over = {}) {
    /** @type {Array<[string, string]>} */
    const reads = [];
    const tools = makeProjectChatTools({
        getProjectRole: async (userId) => (userId === 'ann' ? 'editor' : null),
        getUser: async () => ({ id: 'ann', organizationId: 'org1' }),
        projectOrg: { ...require('./projectOrg'), projectOrgOf: async (p) => p.organizationId || '', belongsToProjectOrg: async () => true },
        membership: { isAllowedIn: (kind) => (over.allowed ? over.allowed(kind) : true) },
        notebooksAllowed: async () => false,
        searchAvailable: async () => false,
        items: {
            notebooks: { listProjectNotebooks: async () => [], getNotebook: async () => null, recordVersion: async () => null },
            documents: { listProjectDocuments: async () => [], getDocument: async () => null },
            meetings: {
                listProjectMeetings: async () => [
                    { id: 'm1', title: 'Kick-off with the client', status: 'completed', updatedAt: '2026-11-20T10:00:00.000Z' },
                    { id: 'm2', title: 'Still transcribing', status: 'processing', updatedAt: '2026-11-21T10:00:00.000Z' },
                ],
                getTranscription: async (id, userId) => { reads.push([id, userId]); return (over.notes || { m1: NOTE })[id] || null; },
            },
        },
    });
    return { tools, reads };
}
const ask = { project: PROJECT, userId: 'ann', orgId: 'org1', session: null };

test('list_project_items lists the meeting notes filed in the project that are ready', async () => {
    const out = JSON.parse(await kit().tools.forAnswer(ask).execute('list_project_items', {}));
    assert.equal(out.ok, true);
    assert.deepEqual(out.items, [{ kind: 'meeting', id: 'm1', name: 'Kick-off with the client', updatedAt: '2026-11-20T10:00:00.000Z' }]);
});

test('read_project_item reads a meeting note as the asker: summary first, then the rest', async () => {
    const { tools, reads } = kit();
    const out = JSON.parse(await tools.forAnswer(ask).execute('read_project_item', { kind: 'meeting', id: 'm1' }));
    assert.equal(out.ok, true);
    assert.equal(out.readOnly, true);
    assert.match(out.content, /^Summary:\nWe agreed on the launch date\./);
    assert.match(out.content, /Decisions:\n- Launch on 1 March/);
    assert.match(out.content, /Send the plan \(Ann\)/);
    assert.deepEqual(reads, [['m1', 'ann']]);
});

test('a meeting note of another project is not read', async () => {
    const out = JSON.parse(await kit({ notes: { m9: { ...NOTE, id: 'm9', projectId: 'other' } } }).tools.forAnswer(ask).execute('read_project_item', { kind: 'meeting', id: 'm9' }));
    assert.equal(out.ok, false);
});

test('a project that can hold meetings offers finding and reading, even when nothing can be made there', async () => {
    const { tools } = kit({ allowed: (kind) => kind === 'meeting' });
    assert.deepEqual((await tools.offered(ask)).map((t) => t.function.name).filter((n) => n.includes('project_item')), ['list_project_items', 'read_project_item']);
});
