/**
 * A direct-chat turn in a project: the meeting notes linked to the project are
 * named once in the volatile system block and read_project_meeting is offered
 * to read one (projects/workTools.mts), for the project this turn validated
 * only. The tool call runs with that same project from the turn, never one the
 * model names.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/turnPhases.projectMeetings.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { offerProjectMeetings } = require('./turnPhases');
const { createToolContextFactory } = require('./toolContext');

const NOTE = '\n\n[PROJECT MEETINGS — "Kantoorverhuizing"]\n- "Overleg kantoorverhuizing", 2026-11-27, id n2';

function turnIn(projectId) {
    return {
        validProjectId: projectId,
        req: { session: { user: { id: 'ann', organizationId: 'org1' } } },
        directChatTools: [{ function: { name: 'web_search' } }],
        volatileMessage: { role: 'system', content: 'Now: 10:00' },
    };
}

const names = (/** @type {{ directChatTools: Array<{ function?: { name?: string } }> }} */ turn) => turn.directChatTools.map(t => t.function?.name);

test('a chat in a project: read_project_meeting is offered and the linked meetings are named, once', async () => {
    /** @type {any[]} */
    const asked = [];
    const forChat = async (/** @type {any} */ who) => {
        asked.push(who);
        return { tools: [{ type: 'function', function: { name: 'read_project_meeting' } }], note: NOTE };
    };
    const turn = turnIn('p1');
    await offerProjectMeetings(turn, 'ann', forChat);
    assert.deepStrictEqual(names(turn), ['web_search', 'read_project_meeting']);
    assert.strictEqual(turn.volatileMessage.content, `Now: 10:00${NOTE}`);
    assert.strictEqual(asked[0].userId, 'ann');
    assert.strictEqual(asked[0].projectId, 'p1', 'the project this turn validated');
    assert.strictEqual(asked[0].orgId, 'org1');
    turn.volatileMessage.content = 'Now: 10:00';
    await offerProjectMeetings(turn, 'ann', forChat);
    assert.deepStrictEqual(names(turn), ['web_search', 'read_project_meeting'], 'offered once');
});

test('a chat outside a project, or one whose project did not validate, gets neither', async () => {
    let called = false;
    const forChat = async () => { called = true; return { tools: [{ type: 'function', function: { name: 'read_project_meeting' } }], note: NOTE }; };
    for (const projectId of [null, undefined, '']) {
        const turn = turnIn(projectId);
        await offerProjectMeetings(turn, 'ann', forChat);
        assert.deepStrictEqual(names(turn), ['web_search']);
        assert.strictEqual(turn.volatileMessage.content, 'Now: 10:00');
    }
    assert.strictEqual(called, false);
});

test('the tool call runs with the project of the turn', () => {
    const ctx = createToolContextFactory(/** @type {any} */ ({ ...turnIn('p1'), userId: 'ann', a2uiUi: false }))({ userAuth: /** @type {any} */ (null), streamed: true });
    assert.strictEqual(ctx.projectId, 'p1');
    const outside = createToolContextFactory(/** @type {any} */ ({ ...turnIn(null), userId: 'ann', a2uiUi: false }))({ userAuth: /** @type {any} */ (null), streamed: true });
    assert.strictEqual(outside.projectId, null);
});
