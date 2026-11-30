// @typecheck strict
/**
 * Trying a mail task with an example mail (./coworkMailDraftTry.mts): a run with the knowledge bases only, no mail
 * context (so no mail tool and no mailbox), the example marked as untrusted mail, and only for an agent mail task.
 *
 * Run: cd server && node --test usecases/coworkMailDraftTry.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { tryMailDraft, TRY_TOOLS, TRY_NOTE } = require('./coworkMailDraftTry.mts');

const TASK = { id: 's1', userId: 'u1', agentId: 'a1', triggerKind: 'app_event', prompt: 'Maak een concept in de toon van merk A.' };

function deps() {
    /** @type {any[]} */
    const claims = [];
    /** @type {any[]} */
    const runs = [];
    return {
        claims, runs,
        deps: {
            claim: async (/** @type {any} */ p) => { claims.push(p); return 'run1'; },
            execute: async (/** @type {any} */ task, /** @type {any} */ opts) => { runs.push({ task, trigger: opts.trigger }); },
        },
    };
}

test('a try is a run of the task with the knowledge bases only, and no mail context', async () => {
    const d = deps();
    const out = await tryMailDraft(TASK, 'u1', { subject: 'Vraag over factuur', body: 'Klopt het bedrag?' }, d.deps);
    assert.deepStrictEqual(out, { runId: 'run1' });
    assert.strictEqual(d.claims[0].triggerKind, 'mail_test');
    assert.match(d.claims[0].triggerRef, /^try:/);
    const trigger = d.runs[0].trigger;
    assert.deepStrictEqual(trigger.toolCeiling, [...TRY_TOOLS]);
    assert.deepStrictEqual(trigger.metadata, { unattended: true }, 'no mailTrigger: the mail tools stay out, nothing reaches a mailbox');
    assert.strictEqual(trigger.runId, 'run1');
    assert.strictEqual(trigger.outsideText, true);
    assert.ok(trigger.prompt.startsWith(TASK.prompt));
    assert.ok(trigger.prompt.includes(TRY_NOTE));
    assert.ok(/<untrusted_email id="[0-9a-f]+">[\s\S]*Klopt het bedrag\?[\s\S]*<\/untrusted_email/.test(trigger.prompt), 'the example is marked as received mail');
    assert.strictEqual(d.runs[0].task.conversationId, null);
});

test('only an agent task that starts on a mail can be tried', async () => {
    const d = deps();
    await assert.rejects(tryMailDraft({ ...TASK, triggerKind: 'schedule' }, 'u1', { subject: 'x', body: 'y' }, d.deps), (/** @type {any} */ e) => e.status === 409);
    await assert.rejects(tryMailDraft({ ...TASK, planId: 'p1' }, 'u1', { subject: 'x', body: 'y' }, d.deps), (/** @type {any} */ e) => e.status === 409);
    assert.deepStrictEqual(d.claims, []);
});
