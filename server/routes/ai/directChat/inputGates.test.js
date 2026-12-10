/**
 * Direct chat input gates: what reaches the logs and what reaches the model.
 *
 *   - The PII gate never logs a slice of the message, a token's real value or
 *     a blocked entity's text: in production those lines go to the log sink
 *     with a request id, which is exactly where the shield promises the
 *     originals never land.
 *   - A regex 'redact' rule redacts the text the model will receive. When the
 *     PII gate has already tokenised the last message, the redaction must not
 *     write the raw message (with the real values) back over the tokens.
 *
 * The real guardrailsRunner, unicode sanitizer, phase events and logger run;
 * the shield, the detector and the stores are stubbed. Synthetic data.
 *
 * Run: cd server && node --test routes/ai/directChat/inputGates.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const NAME = 'Johannes Vermeulen';
const EMAIL = 'johannes.vermeulen@example.org';
const MESSAGE = `Stuur ${NAME} een mail via ${EMAIL} over CASE-4821 vandaag`;
const TOKENISED = 'Stuur [person_1] een mail via [email_1] over CASE-4821 vandaag';
const ENTITIES = [
    { text: NAME, label: 'Person', category: 'Person' },
    { text: EMAIL, label: 'Email', category: 'Email' },
];

const fx = { shield: null, validate: null };

const guardrailEventStore = { logGuardrailEvent: async () => {} };
const orgShield = {
    resolveShieldFor: async () => fx.shield,
    mergeWithOrgShield: (a, b) => a || b,
};
const piiDetection = {
    validateInputForPii: (...args) => fx.validate(...args),
    windowCountFor: () => 1,
};
const dlpRunner = {
    getConversationTokenMapAsync: async () => fx.previousTokens || {},
    getConversationTokenMap: () => ({}),
    mergeTokenMap: () => {},
    getTurnTokenMap: (_convId, map) => map || {},
};

// The pre-flight DLP review: `fx.dlp` scripts the person's choice; a redaction tokenises the last message as the
// real one does (core/dlp/dlpPreflight.js applyRedactionToMessages).
const dlpPreflight = {
    runDlpPreflight: async ({ messages }) => {
        const r = fx.dlp ? fx.dlp() : { outcome: 'proceed', blocked: false };
        if (r.outcome === 'redacted') messages[messages.length - 1].content = r.redactedText;
        return r;
    },
};

const restore = installResolveStub({
    '../../../core/dlp/dlpPreflight': dlpPreflight,
    '../../../stores/configStore': { getConfig: async () => null, getAllConfig: async () => ({}) },
    '../../../core/aiAgent': { getAIConfig: async () => ({}) },
    '../../../stores/guardrailEventStore': guardrailEventStore,
    '../../stores/guardrailEventStore': guardrailEventStore,
    '../../../core/dlp/tokenPreservationPrompt': { buildTokenPreservationAddendum: () => '' },
    '../../../services/orgHealth': { problem: () => {} },
    '../../../auth': { resolveUserOrgIds: async () => new Set(['org1']) },
    '../../../core/privacy/orgShield': orgShield,
    '../privacy/orgShield': orgShield,
    '../../../core/privacy/piiDetection': piiDetection,
    '../privacy/piiDetection': piiDetection,
    '../../../core/dlp/dlpRunner': dlpRunner,
    '../dlp/dlpRunner': dlpRunner,
});

const { runInputGates } = require('./inputGates');
const { resolveAttachmentShield, makeAttachmentScanner } = require('./attachmentScan');
test.after(restore);

/** Run one turn with console captured. Returns the captured lines and messages. */
async function turn() {
    const lines = [];
    const saved = {};
    for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
        saved[m] = console[m];
        console[m] = (...args) => { lines.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); };
    }
    const messages = [
        { role: 'system', content: 'stable' },
        { role: 'system', content: 'volatile' },
        { role: 'user', content: MESSAGE },
    ];
    const events = [];
    let result;
    try {
        result = await runInputGates({
            req: { session: { user: { id: 'u1', organizationId: 'org1' } } },
            res: { end: () => {} },
            send: (type, data) => events.push({ type, data }),
            userId: 'u1',
            convId: 'conv-1',
            message: MESSAGE,
            messages,
            modelId: 'model-1',
            config: { providerType: 'test' },
        });
    } finally {
        for (const m of Object.keys(saved)) console[m] = saved[m];
    }
    return { lines, messages, events, result };
}

/** Every 8-character window of the message, plus each token value and entity text. */
function secrets() {
    const out = new Set([NAME, EMAIL]);
    for (let i = 0; i + 8 <= MESSAGE.length; i++) {
        const w = MESSAGE.slice(i, i + 8);
        // Windows that sit wholly inside the tokenised text are not secret.
        if (!TOKENISED.includes(w)) out.add(w);
    }
    return [...out];
}

function assertNoSecretLogged(lines) {
    for (const line of lines) {
        for (const s of secrets()) {
            assert.ok(!line.includes(s), `a log line carries user content (${JSON.stringify(s)}): ${line}`);
        }
    }
}

const TOKENISE_SHIELD = { enabled: true, piiDetectionAction: 'tokenize', rulesWithNames: [], scope: {} };

test('model scan off skips message, DLP review and upload scans while carrying the tool policy', async () => {
    const toolPiiPolicy = { external: { blockCategories: ['Email'] } };
    fx.shield = { ...TOKENISE_SHIELD, scanChatModel: false, dlpEnabled: true, webSearchGuardEnabled: true, toolPiiPolicy };
    const validate = fx.validate;
    const dlp = fx.dlp;
    let scans = 0;
    fx.validate = fx.dlp = async () => { scans++; };
    try {
        const { messages, events, result } = await turn();
        assert.strictEqual(messages[2].content, MESSAGE);
        assert.strictEqual(result.orgShield.toolPiiPolicy, toolPiiPolicy);
        assert.strictEqual(result.webSearchGuardEnabled, true);
        const { shield } = await resolveAttachmentShield({ session: { user: { id: 'u1' } } });
        assert.strictEqual(shield, null);
        const scanUpload = makeAttachmentScanner({ shield, config: {}, convId: 'conv-1', userId: 'u1', send: type => events.push({ type }), summaries: [] });
        assert.strictEqual(await scanUpload(MESSAGE, null, 'upload.txt'), MESSAGE);
        assert.ok(!events.some(({ type }) => type === 'phase'));
        assert.strictEqual(scans, 0);
    } finally {
        fx.validate = validate;
        fx.dlp = dlp;
    }
});

test('a follow-up scan receives the stored conversation tokens', async () => {
    fx.shield = TOKENISE_SHIELD;
    fx.previousTokens = { '[email_1]': 'first@example.org' };
    let seed;
    fx.validate = async (...args) => { seed = args[4]; return null; };
    try {
        await turn();
        assert.deepStrictEqual(seed, fx.previousTokens);
    } finally { delete fx.previousTokens; }
});

test('a tokenised turn logs no message text and no token value', async () => {
    fx.shield = TOKENISE_SHIELD;
    fx.validate = async () => ({
        tokenizedText: TOKENISED,
        tokenMap: { '[person_1]': NAME, '[email_1]': EMAIL },
        entities: ENTITIES,
    });
    const { lines, messages } = await turn();
    assert.strictEqual(messages[2].content, TOKENISED);
    assert.ok(lines.some(l => l.includes('PII tokenized (2 tokens)')), 'the tokenise line still says how many');
    assertNoSecretLogged(lines);
});

test('a blocked turn logs no message text and no entity text', async () => {
    fx.shield = { ...TOKENISE_SHIELD, piiDetectionAction: 'block' };
    fx.validate = async () => {
        const err = new Error('PII detected (Person, Email)');
        err.piiEntities = ENTITIES;
        throw err;
    };
    const { lines, events } = await turn();
    assert.ok(events.some(e => e.type === 'guardrail_violation'), 'the turn is still blocked');
    assert.ok(lines.some(l => l.includes('PII blocked') && l.includes('2 entities')), 'the block line still says how many');
    assertNoSecretLogged(lines);
});

test('a regex redaction keeps the tokens the PII gate put in', async () => {
    fx.shield = {
        enabled: true,
        piiDetectionAction: 'tokenize',
        rulesWithNames: [{ name: 'case-ref', pattern: 'CASE-\\d{4}' }],
        scope: { userInput: true, agentOutput: true },
        action: 'redact',
    };
    fx.validate = async () => ({
        tokenizedText: TOKENISED,
        tokenMap: { '[person_1]': NAME, '[email_1]': EMAIL },
        entities: ENTITIES,
    });
    const { messages } = await turn();
    const sent = messages[2].content;
    assert.ok(sent.includes('[REDACTED: case-ref]'), sent);
    assert.ok(!sent.includes(NAME), `the real name went back into the prompt: ${sent}`);
    assert.ok(!sent.includes(EMAIL), `the real address went back into the prompt: ${sent}`);
    assert.ok(sent.includes('[person_1]'), sent);
});

test('a message the person chose to redact in the DLP review is stored and read on in its redacted form', async () => {
    fx.shield = { enabled: true, dlpEnabled: true, rulesWithNames: [], scope: {} };
    fx.validate = async () => { throw new Error('the PII gate defers to the DLP review'); };
    fx.dlp = () => ({
        outcome: 'redacted', blocked: false, redactedText: TOKENISED,
        tokenMap: { '[person_1]': NAME, '[email_1]': EMAIL },
        userPrivacyMeta: { dlpRedactedCount: 2, dlpCategories: ['Person', 'Email'] },
    });
    try {
        const { messages, result } = await turn();
        assert.strictEqual(messages[2].content, TOKENISED, 'the model gets the tokens');
        // tokenizedMessage is what the stored row, the memory extractor and the title model read.
        assert.strictEqual(result.tokenizedMessage, TOKENISED);
        assert.deepStrictEqual(result.piiTokenMap, { '[person_1]': NAME, '[email_1]': EMAIL });
    } finally { delete fx.dlp; }
});

test('a DLP review that lets the message through as written leaves it as written', async () => {
    fx.shield = { enabled: true, dlpEnabled: true, rulesWithNames: [], scope: {} };
    fx.dlp = () => ({ outcome: 'proceed', blocked: false });
    try {
        const { result } = await turn();
        assert.strictEqual(result.tokenizedMessage, MESSAGE);
    } finally { delete fx.dlp; }
});
