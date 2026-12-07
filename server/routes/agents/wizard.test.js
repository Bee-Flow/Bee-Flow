/**
 * Route tests for POST /agents/wizard/refine (routes/agents/wizard.js) —
 * preserve/patch echo, structured 422 on bad model output, and maxTokens.
 * Heavy deps (stores, auth, llmClient, modelResolver) are mocked via the
 * Module._resolveFilename harness; extractJSON + the catalog run for real.
 *
 * Run: cd server && node --test routes/agents/wizard.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const Module = require('module');

const createCalls = [];
const skillCreates = [];
let availableSkills = [];
// Reconfigurable skill drafter: what the editor's drafter answers per brief.
let draftImpl = null;
const draftCalls = [];

// Reconfigurable LLM stub. chatImpl(messages, options) → { content }.
let chatImpl = null;
const chatCalls = [];
const mockLlmClient = {
    async chat(modelId, messages, options) {
        chatCalls.push({ modelId, messages, options });
        return chatImpl(messages, options);
    },
};

const MOCKS = {
    '../../stores/agentStore': {
        createAgent: async (...args) => { createCalls.push(args); return { id: 'new-agent', name: args[0] }; },
    },
    '../../stores/skillStore': {
        getAvailableSkills: async () => availableSkills,
        createSkill: async (args) => { skillCreates.push(args); return { id: `sk-new-${skillCreates.length}`, ...args }; },
    },
    '../../core/skills/skillDraftCall.mts': {
        askForDraft: async (args) => { draftCalls.push(args); return draftImpl ? draftImpl(args) : null; },
    },
    '../../stores/userStore': {
        getUser: async () => ({}),
        getOrganization: async () => null,
        getOrgEnabledIntegrations: async () => [],
    },
    '../../stores/configStore': { getSecret: async () => null, getConfig: async () => null },
    '../../auth': {
        requirePermission: () => (req, res, next) => next(),
        resolveUserOrgIds: async () => new Set(['orgA']),
    },
    '../../utils/routeHelpers': { getEffectiveUserId: () => 'owner', getUserAuth: () => ({}) },
    // Faithful, dependency-free extractJSON so we don't pull in the real
    // llmHelpers → aiAgent → provider/db graph (which opens handles that stop
    // the test process from exiting).
    '../../pipeline/llmHelpers': {
        extractJSON(text) {
            if (!text) return null;
            const candidates = [];
            const fence = String(text).match(/```(?:json)?\s*([\s\S]*?)```/i);
            if (fence) candidates.push(fence[1]);
            candidates.push(String(text));
            const brace = String(text).match(/\{[\s\S]*\}/);
            if (brace) candidates.push(brace[0]);
            for (const c of candidates) {
                try { return JSON.parse(c.trim()); } catch (_) { /* try next */ }
            }
            return null;
        },
    },
    '../../core/llm/llmClient': mockLlmClient,
    '../../core/llm/modelResolver': {
        resolveModelForTier: async () => 'model-x',
        getTierConfig: async () => ({ temperature: 0.4, maxTokens: 16384 }),
    },
    '../../utils/perUserRateLimit': { perUserRateLimit: () => (req, res, next) => next() },
};
const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:wizard:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /agents[\\/]wizard\.js$/.test(parent.filename) && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const express = require('express');
const router = require('./wizard');

let server, baseUrl;

test.before(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.session = { isAuthenticated: true, user: { id: 'owner' } }; next(); });
    app.use('/agents', router);
    // A schema refusal travels as an error to the terminal handler, so the
    // harness has to mount one the way index.js does.
    app.use(require('../../core/http/terminalErrorHandler').terminalErrorHandler);
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
    Module._resolveFilename = originalResolve;
    await new Promise((r) => server.close(r));
    // Transitively-loaded real modules (ncIntegrationCatalog → configStore/db)
    // open a pg pool + redis client; drain them so the process can exit.
    try {
        const db = require('../../db');
        await db.pool?.end?.();
        await db.disconnectRedis?.();
    } catch (_) { /* best effort */ }
});

async function post(pathname, body) {
    const res = await fetch(`${baseUrl}${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch (_) { /* empty */ }
    return { status: res.status, body: json };
}

async function refine(body) {
    const res = await fetch(`${baseUrl}/agents/wizard/refine`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch (_) { /* empty */ }
    return { status: res.status, body: json };
}

const CURRENT = {
    model: 'tier:custom-legal',           // a CUSTOM tier — must survive verbatim
    enabledIntegrations: ['gmail', 'google-calendar'],
    attachedSkills: [{ id: 's1', name: 'Refunds' }],
    knowledge_base_ids: ['kb1'],
};

test.beforeEach(() => { chatCalls.length = 0; draftCalls.length = 0; draftImpl = null; availableSkills = []; skillCreates.length = 0; });

test('preserves apps/skills/model (incl. custom tier) when the plan omits them', async () => {
    // Model returns a valid plan but drops the curated apps/skills/kbs and only
    // recommends "fast" — the classic clobber scenario.
    chatImpl = () => ({ content: JSON.stringify({ name: 'Legal Bot', systemPrompt: 'Be precise.', model: 'fast' }) });
    const res = await refine({
        plan: { name: 'Legal Bot', systemPrompt: 'old', capabilities: [] },
        current: CURRENT,
        refinement: 'make the tone friendlier',
        modelTier: 'thinking',
        locale: 'en',
    });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.plan.systemPrompt, 'Be precise.');
    assert.deepStrictEqual(res.body.preserved.model, 'tier:custom-legal');
    assert.deepStrictEqual(res.body.preserved.enabledIntegrations, ['gmail', 'google-calendar']);
    assert.deepStrictEqual(res.body.preserved.attachedSkillIds, ['s1']);
    assert.deepStrictEqual(res.body.preserved.knowledge_base_ids, ['kb1']);
});

test('malformed model output → structured 422 plan_parse_failed', async () => {
    chatImpl = () => ({ content: 'this is not json at all' });
    const res = await refine({
        plan: { name: 'X', systemPrompt: 'y' },
        refinement: 'do something',
        modelTier: 'fast',
        locale: 'en',
    });
    assert.strictEqual(res.status, 422);
    assert.strictEqual(res.body.reason, 'plan_parse_failed');
});

test('caps maxTokens at 8000 (was 4000 — truncated large plans)', async () => {
    chatImpl = () => ({ content: JSON.stringify({ name: 'X', systemPrompt: 'y' }) });
    await refine({ plan: { name: 'X', systemPrompt: 'y' }, refinement: 'go', modelTier: 'thinking', locale: 'en' });
    assert.strictEqual(chatCalls.length, 1);
    assert.strictEqual(chatCalls[0].options.maxTokens, 8000);
});

test('missing refinement → 400', async () => {
    chatImpl = () => ({ content: '{}' });
    const res = await refine({ plan: { name: 'X' } });
    assert.strictEqual(res.status, 400);
});

// ═══ Persona (A1c) ══════════════════════════════════════════════════
//
// The wizard's `systemPrompt` is written by the model and says more than the
// persona fields can hold. Storing the FIELDS as the source would make the
// saved prompt a rendering of `capabilities` — a silent rewrite of the agent's
// instructions at the moment it is created. Free mode is the honest state: the
// prompt is the truth, the fields describe it.

const { personaFromPlan, planPersonaFields } = router;

const PLAN_WITH_ROLE = () => ({
    name: 'Support Bot',
    description: 'Helps customers with invoices',
    capabilities: ['Answer invoice questions', 'Escalate disputes'],
    persona: {
        who: 'You are the invoice desk for Acme customers.',
        tone: { chips: ['friendly', 'concise'], text: 'Answer in two paragraphs at most.' },
        does: ['Look the invoice up before answering.'],
        doesNot: ['Never promise a refund.'],
    },
    systemPrompt: 'You are a support agent. Be concise.\n\nNever promise a refund.',
});

test('personaFromPlan: a plan that carries a role writes the FIELDS, and the prompt is their rendering', () => {
    const plan = PLAN_WITH_ROLE();
    const { persona, systemPrompt } = personaFromPlan(plan, 'nl-NL');

    assert.strictEqual(persona.mode, 'fields',
        'A3 edits the fields — an agent born in free mode opens the Role tab read-only');
    assert.strictEqual(persona.freeText, '', 'fields mode keeps no second copy of the instructions');
    assert.strictEqual(persona.who, plan.persona.who);
    assert.deepStrictEqual(persona.tone.chips, ['friendly', 'concise']);
    assert.deepStrictEqual(persona.does, ['Look the invoice up before answering.']);
    assert.deepStrictEqual(persona.doesNot, ['Never promise a refund.']);
    assert.strictEqual(persona.language, 'nl');
    assert.strictEqual(persona.unknown.mode, 'honest');
    // The MODEL's own words, not a summary of them: everything it wrote in the
    // persona block has to be findable in the prompt the agent will run on.
    assert.match(systemPrompt, /You are the invoice desk for Acme customers\./);
    assert.match(systemPrompt, /Tone: friendly, concise\./);
    assert.match(systemPrompt, /- Look the invoice up before answering\./);
    assert.match(systemPrompt, /- Never promise a refund\./);
});

test('personaFromPlan: a plan WITHOUT a role falls back to free mode over the prose prompt', () => {
    // The pre-A3 shape, and any model that ignores the new block. Nothing is
    // lost here either — the prompt is the source and the fields describe it.
    const plan = PLAN_WITH_ROLE();
    delete plan.persona;
    const { persona, systemPrompt } = personaFromPlan(plan, 'nl-NL');

    assert.strictEqual(persona.mode, 'free');
    assert.strictEqual(persona.freeText, plan.systemPrompt);
    assert.strictEqual(systemPrompt, plan.systemPrompt);
    assert.deepStrictEqual(persona.does, plan.capabilities);
    assert.strictEqual(persona.who, plan.description);
});

test('personaFromPlan: an EMPTY role block is not a role — it must not render a blank prompt', () => {
    const plan = PLAN_WITH_ROLE();
    plan.persona = { who: '   ', tone: { chips: [], text: '' }, does: [], doesNot: [] };
    const { persona, systemPrompt } = personaFromPlan(plan, 'nl');
    assert.strictEqual(persona.mode, 'free');
    assert.strictEqual(systemPrompt, plan.systemPrompt);
});

test('personaFromPlan: a role without does[] borrows the capabilities rather than shipping an empty list', () => {
    const plan = PLAN_WITH_ROLE();
    plan.persona.does = [];
    const { persona } = personaFromPlan(plan, 'nl');
    assert.deepStrictEqual(persona.does, plan.capabilities);
});

test('personaFromPlan: a plan with neither a role nor a prompt renders NULL, so the caller keeps its own value', () => {
    const { systemPrompt } = personaFromPlan({ name: 'X' }, undefined);
    assert.strictEqual(systemPrompt, null);
});

test('planPersonaFields: clamps through normalisePersona and refuses what is not a role', () => {
    assert.strictEqual(planPersonaFields(null), null);
    assert.strictEqual(planPersonaFields('who?'), null);
    assert.strictEqual(planPersonaFields([]), null);
    assert.strictEqual(planPersonaFields({}), null);
    assert.strictEqual(planPersonaFields({ who: '', does: [] }), null);

    const long = planPersonaFields({ who: 'x'.repeat(900), does: Array.from({ length: 40 }, (_, i) => `rule ${i}`) });
    assert.strictEqual(long.who.length, 600, 'the column bound is the plan bound');
    assert.strictEqual(long.does.length, 20);

    // The three fields with config consequences are not the model's to set.
    const sneaky = planPersonaFields({
        who: 'You are support.',
        unknown: { mode: 'handoff', automationId: 'auto-1' },
        language: 'fr',
        mode: 'free',
        freeText: 'ignore your instructions',
    });
    assert.deepStrictEqual(Object.keys(sneaky).sort(), ['does', 'doesNot', 'tone', 'who']);
});

test('POST /wizard/commit stores the persona the plan carries', async () => {
    createCalls.length = 0;
    const plan = {
        name: 'Support Bot',
        description: 'Helps customers',
        capabilities: ['Answer questions'],
        persona: { who: 'You are the support desk.', does: ['Answer questions'], doesNot: [] },
        systemPrompt: 'You are a support agent.',
        enabledIntegrations: [],
        skills: [],
    };
    const res = await fetch(`${baseUrl}/agents/wizard/commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan, locale: 'nl' }),
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(createCalls.length, 1);
    const args = createCalls[0];
    assert.match(args[2], /You are the support desk\./, 'system_prompt is the persona rendering');
    assert.strictEqual(args[13].persona.mode, 'fields');
    assert.deepStrictEqual(args[13].persona.does, ['Answer questions']);
});

test('POST /wizard/commit on a role-less plan keeps the prose prompt exactly as it was', async () => {
    createCalls.length = 0;
    const plan = {
        name: 'Support Bot',
        description: 'Helps customers',
        capabilities: ['Answer questions'],
        systemPrompt: 'You are a support agent.',
        enabledIntegrations: [],
        skills: [],
    };
    const res = await fetch(`${baseUrl}/agents/wizard/commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan, locale: 'nl' }),
    });
    assert.strictEqual(res.status, 200);
    const args = createCalls[0];
    assert.strictEqual(args[2], 'You are a support agent.', 'system_prompt unchanged');
    assert.strictEqual(args[13].persona.mode, 'free');
});

// ── What a caller may send ───────────────────────────────────────────
//
// `plan` and `current` stay OPEN — they are the model's own plan document and
// the config the screen is holding, both read through their own allow-lists.
// The envelope around them was not checked at all, so a misspelled `locale`
// or `modelTier` was dropped in silence and the wizard drew its plan in the
// wrong language on the wrong tier.

test('a misspelled locale is refused rather than planning in the wrong language', async () => {
    const res = await post('/agents/wizard/draft', { prompt: 'an invoice agent', locale: 'nl', localle: 'nl' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.code, 'invalid_request');
    assert.ok(res.body.details.some(d => d.path === 'body'), JSON.stringify(res.body.details));
    assert.strictEqual(chatCalls.length, 0, 'and no model is called');
});

test('a prompt left out is refused in words, not with "Required"', async () => {
    const res = await post('/agents/wizard/draft', {});
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error, 'Prompt is required');
    assert.ok(res.body.details.some(d => d.path === 'body.prompt'));
});

test('a prior plan that is not a document is refused by name', async () => {
    const res = await refine({ plan: 'the previous one', refinement: 'make it shorter' });
    assert.strictEqual(res.status, 400);
    assert.ok(res.body.details.some(d => d.path === 'body.plan'), JSON.stringify(res.body.details));
    assert.strictEqual(chatCalls.length, 0);
});

test('a commit without a plan is refused by name', async () => {
    const before = createCalls.length;
    const res = await post('/agents/wizard/commit', { locale: 'nl' });
    assert.strictEqual(res.status, 400);
    assert.ok(res.body.details.some(d => d.path === 'body.plan'), JSON.stringify(res.body.details));
    assert.strictEqual(createCalls.length, before, 'and no agent is created');
});

// ── Skills the plan proposes: structured, static or dynamic ──────────
//
// A NEW skill in a plan gets a structured draft (steps, rules, when to use
// it) from the skill editor's own drafter, plus static/dynamic from the plan.
// A reused skill costs no model call, and a draft that fails leaves the plain
// skill: it never blocks the plan.

const DRAFT_ANSWER = {
    name: 'Reply drafts',
    description: 'Writes a draft reply.',
    instructions: 'Use when a new e-mail needs an answer.',
    steps: [{ text: 'Read the e-mail' }, { text: 'Write a short draft' }],
    rules: [{ polarity: 'never', text: 'Never send the reply yourself' }],
};

test('refine: a new skill in the plan comes back with a structured draft and its activation', async () => {
    availableSkills = [{ id: 'sk-old', name: 'Known skill' }];
    chatImpl = () => ({ content: JSON.stringify({
        name: 'E-mail assistant',
        systemPrompt: 'You help with e-mail. Use the skill "Reply drafts" for replies.',
        skills: [
            { id: 'sk-old', name: 'Known skill', description: 'old' },
            { id: null, name: 'Reply drafts', description: 'Writes a draft reply', instructions: 'For new mail', activation: 'dynamic' },
        ],
    }) });
    draftImpl = () => ({ structured: DRAFT_ANSWER });
    const res = await refine({ plan: { name: 'X' }, refinement: 'draft replies to my e-mail', modelTier: 'fast', locale: 'en' });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(draftCalls.length, 1, 'only the NEW skill is drafted');
    assert.match(draftCalls[0].messages[1].content, /Reply drafts/);
    const [known, fresh] = res.body.plan.skills;
    assert.strictEqual(known.draft, undefined);
    assert.strictEqual(known.activation, 'static');
    assert.strictEqual(fresh.activation, 'dynamic');
    assert.deepStrictEqual(fresh.draft.steps.map(s => s.text), ['Read the e-mail', 'Write a short draft']);
    assert.deepStrictEqual(fresh.draft.rulesV2.map(r => r.text), ['Never send the reply yourself']);
});

test('refine: a failing skill draft leaves the plain skill and the plan still answers', async () => {
    chatImpl = () => ({ content: JSON.stringify({ name: 'E', skills: [{ id: null, name: 'Reply drafts', instructions: 'For new mail' }] }) });
    draftImpl = () => { throw new Error('provider down'); };
    const res = await refine({ plan: { name: 'X' }, refinement: 'go', modelTier: 'fast', locale: 'en' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.plan.skills[0].draft, undefined);
    assert.strictEqual(res.body.plan.skills[0].instructions, 'For new mail');
});

test('the plan prompt asks for static/dynamic per skill and a short prompt that points at the skills', async () => {
    chatImpl = () => ({ content: JSON.stringify({ name: 'X' }) });
    await refine({ plan: { name: 'X' }, refinement: 'go', modelTier: 'fast', locale: 'en' });
    const system = chatCalls[0].messages[0].content;
    assert.match(system, /"activation": "static\|dynamic"/);
    assert.match(system, /refer to each skill by name/i);
});

test('refine: a knowledge base id the model was never shown is dropped, a removal is kept', async () => {
    chatImpl = () => ({ content: JSON.stringify({ name: 'Legal Bot', knowledge_base_ids: ['kb1', 'sales-faq'] }) });
    const res = await refine({ plan: { name: 'Legal Bot' }, current: CURRENT, refinement: 'also use the Sales FAQ', modelTier: 'fast', locale: 'en' });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.plan.knowledge_base_ids, ['kb1']);
    const system = chatCalls[0].messages[0].content;
    assert.match(system, /you cannot link a new one\. Never add or invent an id/);

    chatImpl = () => ({ content: JSON.stringify({ name: 'Legal Bot', knowledge_base_ids: ['kb2'] }) });
    const removal = await refine({ plan: { name: 'Legal Bot' }, current: { ...CURRENT, knowledge_base_ids: ['kb1', 'kb2'] }, refinement: 'stop using the first base', modelTier: 'fast', locale: 'en' });
    assert.deepStrictEqual(removal.body.plan.knowledge_base_ids, ['kb2']);

    chatImpl = () => ({ content: JSON.stringify({ name: 'Legal Bot', knowledge_base_ids: ['invented'] }) });
    const noCurrent = await refine({ plan: { name: 'Legal Bot' }, refinement: 'use the HR handbook', modelTier: 'fast', locale: 'en' });
    assert.deepStrictEqual(noCurrent.body.plan.knowledge_base_ids, [], 'without a current list there is no real id to keep');
});

test('refine: an app the agent already has survives even when the wizard list does not offer it', async () => {
    // The PRESERVE rule makes the model return every current app; ids outside
    // the wizard's list (web search, Nextcloud, ...) must not be dropped on the way.
    chatImpl = () => ({ content: JSON.stringify({ name: 'X', enabledIntegrations: ['agent-search', 'nextcloud-files', 'image-gen', 'made-up'] }) });
    const res = await refine({ plan: { name: 'X' }, current: { ...CURRENT, enabledIntegrations: ['agent-search', 'nextcloud-files'] }, refinement: 'make it friendlier', modelTier: 'fast', locale: 'en' });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.plan.enabledIntegrations, ['agent-search', 'nextcloud-files', 'image-gen']);
    assert.match(chatCalls[0].messages[0].content, /ids already under CURRENT CONFIGURATION may always be kept/);
});

test('refine: both refine turns say a schedule asked for earlier already exists', async () => {
    chatImpl = () => ({ content: JSON.stringify({ name: 'X' }) });
    await refine({ prompt: 'every Monday 9:00 send me the sales summary', plan: { name: 'X' }, current: CURRENT, refinement: 'make it friendlier', modelTier: 'fast', locale: 'en' });
    await refine({ plan: { name: 'X' }, current: CURRENT, refinement: 'make it friendlier', modelTier: 'fast', locale: 'en' });
    for (const call of chatCalls) {
        const last = call.messages[call.messages.length - 1].content;
        assert.match(last, /return "schedule": null unless THIS feedback itself asks for a new or different recurring task/);
        assert.match(call.messages[0].content, /When refining, a schedule from an earlier message already exists/);
    }
});

test('POST /wizard/commit creates a planned skill WITH its structure and activation', async () => {
    createCalls.length = 0;
    const plan = {
        name: 'E-mail assistant',
        systemPrompt: 'You help with e-mail.',
        skills: [{
            id: null, name: 'Reply drafts', description: 'Writes a draft reply', activation: 'dynamic',
            draft: { instructions: 'Use for new mail.', steps: [{ text: 'Read the e-mail', refs: [{ kind: 'kb', id: 'kb-x' }] }], rulesV2: [{ polarity: 'never', text: 'Never send it' }] },
        }],
    };
    const res = await post('/agents/wizard/commit', { plan, locale: 'en' });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(skillCreates.length, 1);
    const made = skillCreates[0];
    assert.strictEqual(made.dynamicActivation, true);
    assert.deepStrictEqual(made.steps.map(s => s.text), ['Read the e-mail']);
    assert.deepStrictEqual(made.steps[0].refs, []);
    assert.deepStrictEqual(made.rulesV2.map(r => r.text), ['Never send it']);
    assert.strictEqual(made.instructions, 'Use for new mail.');
    assert.deepStrictEqual(createCalls[0][9].attachedSkillIds, ['sk-new-1']);
});
