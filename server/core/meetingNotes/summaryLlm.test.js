/**
 * summaryLlm — smart-tier model resolution, chapters (with per-chapter
 * summaries), the structured artifact pass and per-speaker summaries.
 *
 * Pins:
 *  - resolveSmartModel inspects the tier map for BOTH 'smart' and 'thinking'
 *    before asking the resolver: resolveModelForTierName hardcodes
 *    fallbackTier:'fast', so an install without a configured thinking tier
 *    silently ran meeting summaries on the FAST model;
 *  - generateChapters carries a per-chapter `summary` through validation;
 *  - extractMeetingArtifacts tells a failed pass from an empty meeting;
 *  - generateSpeakerSummaries keeps only the speakers it was asked about.
 *
 * llmClient / speakerEvidence / piiDetection / modelResolver are require-cache
 * stubbed — no DB, no real LLM. Run:
 *   cd server && node --test core/meetingNotes/summaryLlm.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

function stub(p, exports) {
    const filename = require.resolve(p);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
}

// Controllable LLM responses, routed by the system prompt.
let extractionResponse = '[]';   // extractIntroducedNames
let assignmentResponse = '{}';   // identifySpeakerNames assignment
let chaptersResponse = '[]';     // generateChapters
let artifactsResponse = '{}';    // extractMeetingArtifacts
let artifactsThrow = null;       // extractMeetingArtifacts: laat de LLM-call omvallen
let contributionsResponse = '{}';// generateSpeakerSummaries
const chatCalls = [];

stub('../llm/llmClient', {
    chat: async (model, messages, options) => {
        const sys = (messages.find(m => m.role === 'system') || {}).content || '';
        const user = (messages.find(m => m.role === 'user') || {}).content || '';
        chatCalls.push({ model, sys, user, maxTokens: options?.maxTokens });
        if (/List the FIRST NAMES/.test(sys)) return { content: extractionResponse };
        if (/Divide the transcript into/.test(sys)) return { content: chaptersResponse };
        if (/structured artifacts/.test(sys)) {
            // A fallen-over smart tier (time-out, 500, no model): the third outcome, and the only
            // one that must not be allowed to wipe anything.
            if (artifactsThrow) throw artifactsThrow;
            return { content: artifactsResponse };
        }
        if (/THAT PERSON contributed/.test(sys)) return { content: contributionsResponse };
        return { content: assignmentResponse }; // the transcript-analyst assignment prompt
    },
});
// Guard-free: no PII-guard, so evidence is null (the exact failing environment).
stub('./speakerEvidence', { extractSpeakerEvidence: async () => null });
stub('../privacy/piiDetection', { detectPii: async () => null });
// `currentTiers` null → the fixed smart-tier map the LLM-step tests run on;
// the model-resolution tests set their own map.
let currentTiers = null;
const resolveCalls = [];
stub('../llm/modelResolver', {
    getEUAwareTiers: async () => currentTiers || { smart: { modelId: 'smart-model' } },
    resolveModelForTierName: async (tierName, { fallback } = {}) => {
        resolveCalls.push(tierName);
        if (!currentTiers) return tierName === 'smart' ? 'smart-model' : (fallback || 'fast-model');
        // Mirrors the real resolver's hardcoded fast fallback: an unconfigured
        // tier silently yields the fast model.
        return currentTiers[tierName]?.modelId || currentTiers.fast?.modelId || 'fast-model';
    },
});

// The ledger sink (core/llm/surfaceUsage.js): every model call writes a row.
const usageRows = [];
stub('../../stores/usageStore', { logUsage: async (row) => { usageRows.push(row); } });

const {
    resolveSmartModel, generateChapters, extractMeetingArtifacts, generateSpeakerSummaries,
    generateMeetingSummary, generateMeetingTitle,
} = require('./summaryLlm');
const { applySpeakerSummaries, artifactsUsable, ARTIFACTS_FAILED } = require('./transcriptArtifacts');

test.beforeEach(() => {
    currentTiers = null;
    resolveCalls.length = 0;
    chatCalls.length = 0;
    extractionResponse = '[]';
    assignmentResponse = '{}';
    chaptersResponse = '[]';
    artifactsResponse = '{}';
    contributionsResponse = '{}';
});

// ── Smart-tier model resolution ──────────────────────────────────────

test('a hand-written smart tier wins', async () => {
    currentTiers = { smart: { modelId: 'claude-fable-5' }, thinking: { modelId: 'think-1' }, fast: { modelId: 'flash' } };
    assert.strictEqual(await resolveSmartModel('org-1'), 'claude-fable-5');
    assert.deepStrictEqual(resolveCalls, ['smart']);
});

test('falls back to the thinking tier when smart is absent', async () => {
    currentTiers = { thinking: { modelId: 'think-1' }, fast: { modelId: 'flash' } };
    assert.strictEqual(await resolveSmartModel('org-1'), 'think-1');
    assert.deepStrictEqual(resolveCalls, ['thinking']);
});

test('neither smart nor thinking configured → explicit fallback, NEVER the fast model', async () => {
    currentTiers = { fast: { modelId: 'flash-lite' } };
    const model = await resolveSmartModel('org-1');
    assert.strictEqual(model, 'gemini-2.0-flash');
    assert.notStrictEqual(model, 'flash-lite');
    // The resolver must not even be asked — its hardcoded fast fallback is the bug.
    assert.deepStrictEqual(resolveCalls, []);
});

test('empty tier map → explicit fallback', async () => {
    currentTiers = {};
    assert.strictEqual(await resolveSmartModel(null), 'gemini-2.0-flash');
});

// ── LLM steps ────────────────────────────────────────────────────────

test('generateChapters carries a per-chapter summary through validation', async () => {
    const transcript = '[Ewald] 00:00 - 00:10: Opening en welkom.\n[Tom] 00:10 - 00:30: We bespreken de agenda.';
    chaptersResponse = JSON.stringify([
        { title: 'Opening', start: '00:00', summary: 'Ewald opent de vergadering.' },
        { title: 'Agenda', start: '00:10', summary: 'Tom loopt de agenda door.' },
    ]);
    const chapters = await generateChapters(transcript, 'nl', null);
    assert.strictEqual(chapters.length, 2);
    assert.strictEqual(chapters[0].title, 'Opening');
    assert.strictEqual(chapters[0].summary, 'Ewald opent de vergadering.');
    assert.strictEqual(chapters[1].summary, 'Tom loopt de agenda door.');
});

test('generateChapters leaves room for the chapters of a long meeting (a cut-off array loses them)', async () => {
    chatCalls.length = 0;
    chaptersResponse = JSON.stringify([{ title: 'Opening', start: '00:00', summary: 'x' }]);
    await generateChapters('[Ewald] 00:00 - 00:10: Opening.', 'nl', null);
    const call = chatCalls.find(c => /Divide the transcript into/.test(c.sys));
    assert.ok(call.maxTokens >= 8192, `chapters cap ${call.maxTokens}`);
});

test('generateChapters without a summary field still yields valid chapters', async () => {
    const transcript = '[Ewald] 00:00 - 00:10: Opening.\n[Tom] 00:10 - 00:30: Agenda.';
    chaptersResponse = JSON.stringify([
        { title: 'Opening', start: '00:00' },
        { title: 'Agenda', start: '00:10' },
    ]);
    const chapters = await generateChapters(transcript, 'nl', null);
    assert.strictEqual(chapters.length, 2);
    assert.ok(!('summary' in chapters[0]));
});

test('generateChapters accepts numeric-seconds start values (no empty strip)', async () => {
    const transcript = '[Ewald] 00:00 - 00:10: Opening.\n[Tom] 00:10 - 00:30: Agenda.';
    chaptersResponse = JSON.stringify([
        { title: 'Opening', start: 0, summary: 'Opening.' },
        { title: 'Agenda', start: 10, summary: 'Agenda.' },
    ]);
    const chapters = await generateChapters(transcript, 'nl', null);
    assert.strictEqual(chapters.length, 2);
    assert.deepStrictEqual(chapters.map(c => c.start), ['00:00', '00:10']);
});

test('extractMeetingArtifacts validates due dates, defaults open, and filters person-name tags', async () => {
    const transcript = '[Ewald] 00:00 - 00:10: We besluiten plan A.\n[Tom] 12:30 - 12:40: Ik lever het rapport vrijdag.';
    artifactsResponse = JSON.stringify({
        actionItems: [
            { text: 'Rapport opleveren', assignee: 'Tom', timestamp: '12:30', due: '2026-07-31' },
            { text: 'Zonder deadline', assignee: 'Ewald', timestamp: '00:00', due: 'volgende week' }, // junk due → dropped
            { text: 'Verjaard', assignee: 'Tom', timestamp: '00:00', due: '2030-01-01' },             // >2y out → dropped
        ],
        decisions: [{ text: 'Plan A goedgekeurd', timestamp: '00:00' }, { text: '', timestamp: '00:05' }],
        questions: [{ text: 'Wie regelt budget?', timestamp: '12:30' }],
        tags: ['planning', 'Tom', 'budget', 'PLANNING', 'ewald de boer'],
    });

    const artifacts = await extractMeetingArtifacts(transcript, 'nl', null, {
        meetingDateIso: '2026-07-24',
        personNames: ['Tom Smit', 'Ewald de Boer'],
    });

    assert.strictEqual(artifacts.actionItems.length, 3);
    assert.strictEqual(artifacts.actionItems[0].due, '2026-07-31');
    assert.ok(!('due' in artifacts.actionItems[1]), 'non-ISO due is dropped');
    assert.ok(!('due' in artifacts.actionItems[2]), 'implausibly far due is dropped');
    assert.strictEqual(artifacts.actionItems[0].done, false);
    // M3: the extractor marks its own output. core/meetingNotes/actionItems.js
    // deletes exactly the `source:'ai'` items on a regenerate and keeps the
    // rest, so an unmarked producer would leave that rule leaning on the
    // `ai-<n>` id namespace alone.
    assert.ok(artifacts.actionItems.every((i) => i.source === 'ai'), 'extracted items are marked as the AI\'s');
    // M4: and the model records its OWN text as a reference point. Without this stamp the merge cannot
    // tell a text that a person corrected by hand from a text that the model phrased differently this time,
    // and "Regenerate" silently puts the correction back.
    assert.ok(artifacts.actionItems.every((i) => i.aiText === i.text), 'de extractor legt zijn eigen tekst vast');

    // Empty-text decision dropped; ids assigned.
    assert.deepStrictEqual(artifacts.decisions, [{ id: 'd-0', text: 'Plan A goedgekeurd', timestamp: '00:00' }]);
    // `open` defaults to true when the model omits it.
    assert.deepStrictEqual(artifacts.questions, [{ id: 'q-0', text: 'Wie regelt budget?', timestamp: '12:30', open: true }]);
    // Person names (full + first) and case-duplicates never become tags.
    assert.deepStrictEqual(artifacts.tags, ['planning', 'budget']);
});

test('an unparseable reply is reported as a FAILED pass, not as an empty meeting', async () => {
    // These used to be the same answer, and a caller that overwrites on the strength of it erased
    // everything the last good pass had found.
    //
    // The distinction used to sit in a FLAG beside four empty lists, and that is exactly what a writer forgets
    // to take along. Now the value carries it: a failed pass has NO lists at all, so there is nothing to read
    // off in order to overwrite it.
    artifactsResponse = 'sorry, no JSON today';
    const artifacts = await extractMeetingArtifacts('[X] 00:00 - 00:05: hoi', 'nl', null);
    assert.strictEqual(artifacts, ARTIFACTS_FAILED, 'de ene gedeelde mislukt-waarde');
    assert.strictEqual(artifacts.ok, false);
    assert.strictEqual(artifacts.actionItems, undefined, 'geen lege lijst om mee te wissen');
    assert.strictEqual(artifacts.decisions, undefined);
    assert.strictEqual(artifacts.questions, undefined);
    assert.strictEqual(artifacts.tags, undefined);
    assert.strictEqual(artifactsUsable(artifacts), false);
});

test('an extractor whose LLM call THROWS reports the same failed pass', async () => {
    // The third outcome by the other route: time-out, 500, no model. Here too no empty lists: a caller that
    // writes this away would wipe action items, decisions and questions of a completed note.
    artifactsThrow = new Error('smart tier timed out after 540000ms');
    try {
        const artifacts = await extractMeetingArtifacts('[X] 00:00 - 00:05: hoi', 'nl', null);
        assert.strictEqual(artifacts, ARTIFACTS_FAILED);
        assert.strictEqual(artifacts.actionItems, undefined);
        assert.strictEqual(artifactsUsable(artifacts), false);
    } finally {
        artifactsThrow = null;
    }
});

test('een AFGEKAPT antwoord is ook een mislukte pass, geen halfvolle vergadering', async () => {
    // The fourth outcome, and the most dangerous: the model hits the output-token ceiling in the middle of
    // "decisions". parseJsonObject then salvages the keys that were still complete and closes the object
    // itself, and the keys that it did not reach are simply GONE. Before this fix, `asArray` turned those
    // into empty lists, the gate said YES, and a single press on "Regenerate" wiped all stored AI decisions
    // and questions of precisely the long meeting that hit the ceiling.
    artifactsResponse = '{"actionItems": [{"text": "Offerte sturen", "assignee": "Tom", "timestamp": "00:02"}], "decisions": [{"text": "Budget goedge';
    const artifacts = await extractMeetingArtifacts('[X] 00:00 - 00:05: hoi', 'nl', null);
    assert.strictEqual(artifacts, ARTIFACTS_FAILED, 'afgekapt = niet gelezen, dus de mislukt-waarde');
    assert.strictEqual(artifacts.actionItems, undefined, 'ook de sleutel die het WEL haalde vervangt niets');
    assert.strictEqual(artifacts.decisions, undefined);
    assert.strictEqual(artifactsUsable(artifacts), false);
});

test('een compleet antwoord dat een sleutel WEGLAAT is nog steeds een geslaagde pass', async () => {
    // The flip side, so that the rule above does not quietly become "every incomplete answer fails": this answer
    // is whole (no salvage), the model simply does not mention `decisions`. That is the model saying "no
    // decisions", and that MAY clear an outdated list.
    artifactsResponse = JSON.stringify({ actionItems: [], questions: [], tags: [] });
    const artifacts = await extractMeetingArtifacts('[X] 00:00 - 00:05: hoi', 'nl', null);
    assert.strictEqual(artifacts.ok, true);
    assert.deepStrictEqual(artifacts.decisions, []);
    assert.strictEqual(artifactsUsable(artifacts), true);
});

test('a meeting that genuinely produced nothing is a SUCCESSFUL empty pass', async () => {
    artifactsResponse = JSON.stringify({ actionItems: [], decisions: [], questions: [], tags: [] });
    const artifacts = await extractMeetingArtifacts('[X] 00:00 - 00:05: hoi', 'nl', null);
    assert.strictEqual(artifacts.ok, true, 'empty is not the same as failed');
    assert.deepStrictEqual(artifacts.actionItems, []);
    // Leeg-maar-gelukt MAG wél vervangen: anders blijven verouderde AI-rijen
    // eeuwig staan.
    assert.strictEqual(artifactsUsable(artifacts), true);
});

test('generateSpeakerSummaries keeps only the speakers it was asked about', async () => {
    const transcript = '[Ewald] 00:00 - 00:10: Opening.\n[Tom] 00:10 - 00:30: Agenda.';
    contributionsResponse = JSON.stringify({
        Ewald: 'Ewald opende het overleg en zette de agenda neer.',
        Tom: 'Tom liep de planning door en nam de opvolging op zich.',
        Sandra: 'Sandra was er niet bij.',   // invented — never asked about
        Johan: '   ',                        // empty after trim
    });

    const summaries = await generateSpeakerSummaries(transcript, ['Ewald', 'Tom', 'Johan'], 'nl', null);
    assert.deepStrictEqual(Object.keys(summaries).sort(), ['Ewald', 'Tom']);
    assert.strictEqual(summaries.Ewald, 'Ewald opende het overleg en zette de agenda neer.');

    // The participants are named in the prompt so the model can echo the keys.
    const call = chatCalls.find(c => /THAT PERSON contributed/.test(c.sys));
    assert.match(call.user, /Participants: Ewald, Tom, Johan/);
    // And the prompt must forbid exactly what the chat version produced.
    assert.match(call.sys, /NO bullet points, NO timestamps/);
    assert.strictEqual(call.model, 'smart-model');
});

test('generateSpeakerSummaries caps a runaway summary and survives junk', async () => {
    const transcript = '[Tom] 00:00 - 00:10: Hoi.';
    contributionsResponse = JSON.stringify({ Tom: 'x'.repeat(2000) });
    const capped = await generateSpeakerSummaries(transcript, ['Tom'], 'nl', null);
    assert.strictEqual(capped.Tom.length, 800);

    contributionsResponse = 'sorry, no JSON';
    assert.deepStrictEqual(await generateSpeakerSummaries(transcript, ['Tom'], 'nl', null), {});

    // No speakers or no transcript → no LLM call at all.
    chatCalls.length = 0;
    assert.deepStrictEqual(await generateSpeakerSummaries(transcript, [], 'nl', null), {});
    assert.deepStrictEqual(await generateSpeakerSummaries('', ['Tom'], 'nl', null), {});
    assert.strictEqual(chatCalls.length, 0);
});

test('applySpeakerSummaries merges onto the stat rows without touching the stats', () => {
    const speakers = [
        { id: 'Tom', speakingSeconds: 750, segments: 34 },
        { id: 'Sandra', speakingSeconds: 300, segments: 12 },
    ];
    const merged = applySpeakerSummaries(speakers, { Tom: 'Tom leidde de demo.' });
    assert.deepStrictEqual(merged[0], { id: 'Tom', speakingSeconds: 750, segments: 34, summary: 'Tom leidde de demo.' });
    // A speaker without a summary keeps no empty key…
    assert.ok(!('summary' in merged[1]));
    // …and the input array is never mutated.
    assert.ok(!('summary' in speakers[0]));
    // Nothing to merge → the original rows come straight back.
    assert.strictEqual(applySpeakerSummaries(speakers, {}), speakers);
    assert.strictEqual(applySpeakerSummaries(speakers, null), speakers);
});

test('generateChapters distributes titled chapters evenly when every timestamp is unusable', async () => {
    const transcript = '[X] 00:00 - 00:10: a.\n[Y] 00:20 - 00:30: b.'; // lastEnd 30
    chaptersResponse = JSON.stringify([
        { title: 'Intro', start: 'notatime', summary: 'sa' },
        { title: 'Body', start: 'garbage', summary: 'sb' },
        { title: 'End', start: 9999 }, // past the end → dropped by sanitize
    ]);
    const chapters = await generateChapters(transcript, 'nl', null);
    // The strip must NOT vanish: titled chapters are kept and spaced evenly.
    assert.strictEqual(chapters.length, 3);
    assert.deepStrictEqual(chapters.map(c => c.title), ['Intro', 'Body', 'End']);
    assert.deepStrictEqual(chapters.map(c => c.start), ['00:00', '00:10', '00:20']);
    assert.strictEqual(chapters[0].summary, 'sa');
    assert.strictEqual(chapters[1].summary, 'sb');
    assert.ok(!('summary' in chapters[2]));
});

// ── The usage ledger ─────────────────────────────────────────────────

test('every meeting LLM step writes a usage row: owner, org, source, model', async () => {
    const { areaOf } = require('../../shared/usageAreas');
    usageRows.length = 0;
    await generateMeetingSummary('A: hello', 'en', 'org-1', { userId: 'u1' });
    await generateMeetingTitle('A summary', 'en', 'org-1', { userId: 'u1' });
    await extractMeetingArtifacts('A: hello', 'en', 'org-1', { userId: 'u1' });
    await generateChapters('A: hello', 'en', 'org-1', { userId: 'u1' });
    await generateSpeakerSummaries('A: hello', ['A'], 'en', 'org-1', { userId: 'u1' });
    assert.deepStrictEqual(usageRows.map((r) => r.source),
        ['meeting_summary', 'meeting_summary', 'meeting_actions', 'meeting_summary', 'meeting_summary']);
    for (const row of usageRows) {
        assert.strictEqual(row.user_id, 'u1');
        assert.strictEqual(row.organization_id, 'org-1');
        assert.ok(row.model, 'the model is named');
        assert.strictEqual(row.prompt_tokens, 0, 'a reply without usage is a zero-token row, not no row');
        assert.notStrictEqual(areaOf(row.source), 'other');
    }
});

test('a caller that names no owner still logs the organisation', async () => {
    usageRows.length = 0;
    await generateChapters('A: hello', 'en', 'org-1');
    assert.strictEqual(usageRows[0].user_id, null);
    assert.strictEqual(usageRows[0].organization_id, 'org-1');
});
