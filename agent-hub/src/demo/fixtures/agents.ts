/**
 * Fixtures for the Agent editor demo.
 *
 * A small team of assistants an organisation would plausibly have built, with
 * the LinkedIn writer opened by default so a visitor lands on a filled-in
 * editor — role description, instructions, model tier, attached skills — and
 * not on the empty "create your first agent" wizard.
 *
 * Instructions are written in Dutch on the two Dutch-facing assistants
 * because that is what a real Dutch team's prompt looks like; the product is
 * language-agnostic and it is more honest than pretending everything is
 * authored in English.
 *
 * Every agent, skill and knowledge base named here is invented.
 */

import { COMMON_ROUTES, daysAgo } from './common';
import { pick } from '../lang';
import { demoDate } from '../demoClock';

interface DemoAgent {
    id: string;
    name: string;
    description: string;
    avatar: string;
    model: string;
    system_prompt: string;
    category_id: string | null;
    starter_prompts: string[];
    shared_groups: string[];
    embed_enabled: boolean;
    threads_enabled: boolean;
    workspace_enabled: boolean;
    is_published: boolean;
    rev: number;
    created_at: string;
    updated_at: string;
    config: { avatar: string; systemPrompt: string; temperature: number; maxTokens: number };
    createdAt?: string;
    updatedAt?: string;
}

interface AgentInput {
    id: string;
    name: string;
    description: string;
    avatar: string;
    model: string;
    systemPrompt: string;
    category?: string | null;
    published?: boolean;
    createdAt: string;
    updatedAt: string;
}

interface DemoSkill {
    id: string;
    name: string;
    description: string;
    updatedAt: string;
}

interface DemoKb {
    id: string;
    name: string;
    documentCount: number;
    chunkCount: number;
    updatedAt: string;
}

interface AgentsState {
    agents: DemoAgent[];
    skills: DemoSkill[];
    kbs: DemoKb[];
}

type RefineBody = {
    plan?: { name?: string; description?: string; avatar?: string; systemPrompt?: string; capabilities?: unknown };
    current?: { model?: string | null; enabledIntegrations?: string[]; attachedSkills?: string[]; knowledge_base_ids?: string[] };
    refinement?: string;
};

/**
 * BuilderSplit reads the agent as SNAKE_CASE top-level fields —
 * `initialAgent.system_prompt`, `.category_id`, `.starter_prompts`,
 * `.embed_enabled`, `.shared_groups`, `.rev` — not from a nested `config`.
 * A camelCase `config.systemPrompt` fixture left the Instructions box showing
 * its placeholder while everything around it looked correct, which reads as
 * "the demo has no content" rather than "the fixture used the wrong key".
 */
function agent({ id, name, description, avatar, model, systemPrompt, category = null, published = false, createdAt, updatedAt }: AgentInput): DemoAgent {
    return {
        id,
        name,
        description,
        avatar,
        model,
        system_prompt: systemPrompt,
        category_id: category,
        // The chips a user sees before they type anything. An empty list made
        // the panel look half-built; these also demonstrate what a good
        // starter prompt is — a task, not a greeting.
        starter_prompts: pick({
            en: [
                'Write a post about our new Microsoft 365 integration',
                'Rewrite this text shorter and without jargon',
                'Come up with three angles for a post about data security',
            ],
            nl: [
                'Schrijf een post over onze nieuwe integratie met Microsoft 365',
                'Herschrijf deze tekst korter en zonder jargon',
                'Bedenk drie invalshoeken voor een post over dataveiligheid',
            ],
        }),
        shared_groups: [],
        embed_enabled: false,
        threads_enabled: true,
        workspace_enabled: false,
        is_published: published,
        rev: 1,
        created_at: createdAt,
        updated_at: updatedAt,
        // Kept because the list card and a few older call sites read these.
        config: { avatar, systemPrompt, temperature: 0.7, maxTokens: 2048 },
    };
}

const LINKEDIN_AGENT_ID = 'agent_demo_linkedin';

const AGENTS = (): DemoAgent[] => ([
    agent({
        id: LINKEDIN_AGENT_ID,
        name: pick({ en: 'LinkedIn writer', nl: 'LinkedIn Schrijver' }),
        description: pick({
            en: 'I help you write and improve punchy LinkedIn posts, matched to your brand voice and audience.',
            nl: 'Ik help je pakkende LinkedIn-posts te schrijven en verbeteren, afgestemd op jullie merkstem en doelgroep.',
        }),
        avatar: '✍️',
        model: 'fast',
        systemPrompt: pick({
            en: [
                'You are the LinkedIn content writer for our company. You help write and improve LinkedIn posts that fit our brand voice: professional, approachable and energetic.',
                '',
                'Ask about the topic, the audience and the goal of the post (for example awareness, engagement, thought leadership) when this is not clear.',
                '',
                'Write posts with a strong opening (hook), a clear core with concrete value, and a clear call to action. Avoid heavy jargon and clichés, and avoid overusing hashtags or emoji unless explicitly asked.',
                '',
                'Always stay within the scope of LinkedIn content creation.',
            ],
            nl: [
                'Je bent de LinkedIn-contentschrijver voor ons bedrijf. Je helpt bij het schrijven en verbeteren van LinkedIn-posts die passen bij onze merkstem: professioneel, toegankelijk en energiek.',
                '',
                'Vraag door naar het onderwerp, de doelgroep en het gewenste doel van de post (bijv. naamsbekendheid, engagement, thought leadership) als dit niet duidelijk is.',
                '',
                'Schrijf posts met een sterke opening (hook), een heldere kern met concrete waarde, en een duidelijke call-to-action. Gebruik geen overdreven jargon of clichés, en vermijd overmatig gebruik van hashtags of emoji\'s tenzij expliciet gevraagd.',
                '',
                'Blijf altijd binnen de scope van LinkedIn-contentcreatie.',
            ],
        }).join('\n'),
        createdAt: daysAgo(38),
        updatedAt: daysAgo(2),
    }),
    agent({
        id: 'agent_demo_contracts',
        name: pick({ en: 'Contract questions', nl: 'Contractvragen' }),
        description: pick({
            en: 'Answers questions about our own contracts and general terms, with source references.',
            nl: 'Beantwoordt vragen over onze eigen contracten en algemene voorwaarden, met bronvermelding.',
        }),
        avatar: '📄',
        model: 'thinking',
        published: true,
        systemPrompt: pick({
            en: 'You answer questions about our contracts solely on the basis of the connected knowledge base. Always cite the clause you rely on. If the answer is not in the sources, say so explicitly instead of guessing.',
            nl: 'Je beantwoordt vragen over onze contracten uitsluitend op basis van de aangesloten kennisbank. Citeer altijd de clausule waarop je je baseert. Als het antwoord niet in de bronnen staat, zeg dat dan expliciet in plaats van te gokken.',
        }),
        createdAt: daysAgo(96),
        updatedAt: daysAgo(11),
    }),
    agent({
        id: 'agent_demo_onboarding',
        name: 'Onboarding buddy',
        description: pick({
            en: 'Answers the questions every new colleague asks in their first two weeks.',
            nl: 'Beantwoordt de vragen die elke nieuwe collega in de eerste twee weken stelt.',
        }),
        avatar: '🧭',
        model: 'fast',
        published: true,
        systemPrompt: pick({
            en: 'You help new colleagues find their way. Answer from the handbook knowledge base, keep it short, and link to the source page. If something looks out of date, say so rather than repeating it confidently.',
            nl: 'Je helpt nieuwe collega\'s hun weg te vinden. Antwoord vanuit de kennisbank met het handboek, houd het kort en verwijs naar de bronpagina. Lijkt iets verouderd, zeg dat dan in plaats van het stellig te herhalen.',
        }),
        createdAt: daysAgo(150),
        updatedAt: daysAgo(30),
    }),
]);

const SKILLS = (): DemoSkill[] => ([
    {
        id: 'skill_demo_tone',
        name: pick({ en: 'Brand voice', nl: 'Merkstem' }),
        description: pick({ en: 'Our writing rules: active, concrete, no superlatives.', nl: 'Onze schrijfregels: actief, concreet, geen superlatieven.' }),
        updatedAt: daysAgo(20),
    },
    {
        id: 'skill_demo_review',
        name: pick({ en: 'Post review checklist', nl: 'Post-review checklist' }),
        description: pick({ en: 'Checks a draft for hook, value and call to action.', nl: 'Loopt een concept na op hook, waarde en call-to-action.' }),
        updatedAt: daysAgo(41),
    },
]);

const KBS = (): DemoKb[] => ([
    { id: 'kb_demo_brand', name: pick({ en: 'Brand & tone of voice', nl: 'Merk & tone of voice' }), documentCount: 12, chunkCount: 148, updatedAt: daysAgo(20) },
    { id: 'kb_demo_contracts', name: pick({ en: 'Contracts', nl: 'Contracten' }), documentCount: 87, chunkCount: 2431, updatedAt: daysAgo(4) },
    { id: 'kb_demo_handbook', name: pick({ en: 'Staff handbook', nl: 'Personeelshandboek' }), documentCount: 34, chunkCount: 612, updatedAt: daysAgo(66) },
]);

export function createState(): AgentsState {
    return { agents: AGENTS(), skills: SKILLS(), kbs: KBS() };
}

/**
 * Rewrite an instruction block from a plain-language request.
 *
 * Deterministic and small on purpose — the demo has no model. It recognises a
 * few common asks so the change reads as considered rather than random, and
 * otherwise appends the request as an explicit rule, which is what a careful
 * human editor would do with an instruction they did not want to lose.
 */
function refineInstructions(currentPrompt: string, ask: string): string {
    const base = String(currentPrompt || '').trimEnd();
    const lower = ask.toLowerCase();
    if (!ask) return base;

    const RULES: { match: RegExp; line: string }[] = [
        {
            match: /nederlands|dutch|in het nl/,
            line: pick({
                en: 'Always answer in Dutch, unless the user explicitly asks for another language.',
                nl: 'Antwoord altijd in het Nederlands, tenzij de gebruiker expliciet om een andere taal vraagt.',
            }),
        },
        {
            match: /vriendelijk|friendly|informal|warmer|toon|tone/,
            line: pick({
                en: 'Keep the tone warm and approachable: write like a helpful colleague, without becoming jovial or casual.',
                nl: 'Houd de toon warm en toegankelijk: schrijf zoals een behulpzame collega, zonder joviaal of populair te worden.',
            }),
        },
        {
            match: /samenvat|summar|afsluit|conclusion/,
            line: pick({
                en: 'End every answer with a short summary of at most two sentences.',
                nl: 'Sluit elk antwoord af met een korte samenvatting van maximaal twee zinnen.',
            }),
        },
        {
            match: /kort|beknopt|concise|shorter|brief/,
            line: pick({
                en: 'Keep answers concise: get to the point and leave out filler sentences.',
                nl: 'Houd antwoorden beknopt: kom meteen ter zake en laat opvulzinnen weg.',
            }),
        },
        {
            match: /bron|citat|cite|source/,
            line: pick({
                en: 'State the source you rely on for every factual claim; if there is none, say so explicitly.',
                nl: 'Vermeld bij elke feitelijke bewering de bron waarop je je baseert; als die er niet is, zeg dat expliciet.',
            }),
        },
    ];

    const hit = RULES.find((r: { match: RegExp; line: string }) => r.match.test(lower));
    const addition = hit ? hit.line : `${ask.charAt(0).toUpperCase()}${ask.slice(1)}`;

    // Idempotent: asking twice must not duplicate the rule.
    if (base.includes(addition)) return base;
    return `${base}\n\n${addition}`;
}

const find = <T extends { id: string }>(list: T[], id: string): T | null => list.find((x: T) => x.id === id) || null;
const notFound = () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });

export const ROUTES = {
    ...COMMON_ROUTES,

    // AgentStudio reads a bare array here, not an envelope.
    'GET /agents/all': ({ state }: { state: AgentsState }) => state.agents,
    'GET /agents/system': () => [],
    /**
     * Who uses this agent. A2 step 1 gave the editor a Used-by tab that queries this
     * route on EVERY opening. Without a fixture it was a silent 404, which the tab
     * (rightly) draws as "could not be read", in a demo where nothing is broken.
     * It stands before `GET /agents/:id`, the same order that knowledge.js keeps.
     *
     * The two routines carry the names from the ai-tasks list below, so that the demo
     * does not tell two different stories about the same agent.
     */
    'GET /agents/:id/usage': () => ({
        usage: [
            { kind: 'automation', id: 'auto_demo_spend_report', title: pick({ en: 'Weekly AI/SaaS spend report', nl: 'Weekrapport softwarekosten' }), role: 'AI step', lastAt: daysAgo(1) },
            { kind: 'automation', id: 'auto_demo_competitors', title: 'Competitor changes digest', role: 'AI step', lastAt: daysAgo(3) },
        ],
    }),

    /**
     * The app action catalogue that the Tools card reads (A2 step 3). It stands before
     * `GET /agents/:id`, otherwise that route catches it as an agent with the id
     * "tool-catalog" and yields a 404. The card then reports, in a demo where nothing
     * is broken, that it could not read the catalogue.
     *
     * Small on purpose: two apps with a read action and a send action, so that the
     * demo shows both an open and a locked confirmation switch, plus one app without
     * a user connection ("As: Bee Flow").
     */
    'GET /agents/tool-catalog': () => ({
        apps: [
            {
                id: 'gmail',
                label: 'Gmail',
                available: true,
                actionsKnown: true,
                provider: 'google',
                actions: [
                    { name: 'gmail_search', label: 'gmail search', description: 'Search mail', effect: 'reads' },
                    { name: 'gmail_compose', label: 'gmail compose', description: 'Write an email', effect: 'sends' },
                    { name: 'gmail_create_draft', label: 'gmail create draft', description: 'Save a draft', effect: 'writes' },
                ],
            },
            {
                id: 'google-drive',
                label: 'Drive',
                available: true,
                actionsKnown: true,
                provider: 'google',
                actions: [
                    { name: 'drive_search', label: 'drive search', description: 'Find files', effect: 'reads' },
                    { name: 'drive_upload_file', label: 'drive upload file', description: 'Upload a file', effect: 'writes' },
                ],
            },
            {
                id: 'agent-search',
                label: 'Web Search',
                available: true,
                actionsKnown: true,
                provider: null,
                actions: [{ name: 'web_search', label: 'web search', description: 'Search the internet', effect: 'reads' }],
            },
        ],
        degraded: false,
        providersKnown: true,
        lendingEnabled: false,
    }),

    'GET /agents/:id': ({ state, params }: { state: AgentsState; params: Record<string, string> }) => find(state.agents, params.id) || notFound(),
    'PUT /agents/:id': ({ state, params, body }: { state: AgentsState; params: Record<string, string>; body: Partial<DemoAgent> | null }) => {
        const a = find(state.agents, params.id);
        if (!a) return notFound();
        Object.assign(a, body || {});
        a.updatedAt = demoDate().toISOString();
        return { success: true, agent: a };
    },
    'POST /agents': ({ state, body }: { state: AgentsState; body: { name?: string; description?: string } | null }) => {
        const created = {
            ...AGENTS()[0],
            id: `agent_demo_new_${state.agents.length + 1}`,
            name: body?.name || 'New assistant',
            description: body?.description || '',
            createdAt: demoDate().toISOString(),
            updatedAt: demoDate().toISOString(),
        };
        state.agents.unshift(created);
        return { success: true, agent: created };
    },
    'DELETE /agents/:id': ({ state, params }: { state: AgentsState; params: Record<string, string> }) => {
        state.agents = state.agents.filter((a: DemoAgent) => a.id !== params.id);
        return { success: true };
    },

    // ── Editor bootstrap ──
    // These four return BARE ARRAYS, not envelopes — AgentEditorBootstrapContext
    // does `setAllSkills(await res.json())` and the consumers then call
    // `.map` on it directly. Wrapping them crashes the editor with
    // "(x || []).map is not a function", which an envelope-shaped fixture
    // makes look like a component bug rather than a fixture one.
    'GET /api/skills': ({ state }: { state: AgentsState }) => state.skills,
    'GET /agents/categories': () => ([
        { id: 'cat_legal', name: 'Legal' },
        { id: 'cat_hr', name: 'HR' },
        { id: 'cat_marketing', name: 'Marketing' },
    ]),
    'GET /api/knowledge': ({ state }: { state: AgentsState }) => state.kbs,
    // BuilderSplit does setAllKbs(await res.json()) — bare array again.
    'GET /api/kb': ({ state }: { state: AgentsState }) => state.kbs,
    'GET /api/kb/categories': () => ([
        { id: 'kbc_internal', name: 'Internal', icon: 'Building2' },
        { id: 'kbc_product', name: 'Product', icon: 'Package' },
        { id: 'kbc_commercial', name: 'Commercial', icon: 'Handshake' },
    ]),

    // The editor offers automations to attach; an empty list renders its real
    // empty state rather than a 404-shaped hole.
    'GET /api/automation': () => ({ automations: [] }),
    // The agent's schedules panel reads the Cowork list (items that run as an agent).
    'GET /api/cowork': () => ({
        schedules: [
            { id: 'auto_demo_spend_report', title: pick({ en: 'Weekly AI/SaaS spend report', nl: 'Weekrapport softwarekosten' }), agentId: 'agent_demo_contracts', isActive: true, repeatInterval: 'weekly' },
            { id: 'auto_demo_competitors', title: 'Competitor changes digest', agentId: 'agent_demo_contracts', isActive: true, repeatInterval: 'weekly' },
            { id: 'auto_demo_tender_watch', title: 'Tender watch — new publications', agentId: 'agent_demo_contracts', isActive: false, repeatInterval: 'daily' },
        ],
        maxSchedules: 25,
    }),

    // ── Refine ──
    // The editor's chat pane posts here and folds `plan` back into the agent
    // via mergeRefinedPlan, so returning a real plan makes the Instructions
    // box visibly rewrite itself — which is the whole point of the pane. A
    // 404 here surfaced as a red "Not available in the demo" and taught a
    // visitor nothing.
    //
    // The rewrite is deterministic string work, not a model: a handful of
    // recognised intents plus a generic "append it as a rule" fallback. The
    // reply says so rather than implying an LLM ran.
    'POST /agents/wizard/refine': ({ body }: { body: RefineBody | null }) => {
        const plan = body?.plan || {};
        const current = body?.current || {};
        const ask = String(body?.refinement || '').trim();

        return {
            plan: {
                name: plan.name || '',
                description: plan.description || '',
                avatar: plan.avatar || '',
                systemPrompt: refineInstructions(plan.systemPrompt || '', ask),
                capabilities: Array.isArray(plan.capabilities) ? plan.capabilities : [],
            },
            // Echoed verbatim: the merge treats these as "do not touch", which
            // is what stops a tone tweak from wiping the model or the skills.
            preserved: {
                model: current.model ?? null,
                enabledIntegrations: current.enabledIntegrations || [],
                attachedSkills: current.attachedSkills || [],
                knowledge_base_ids: current.knowledge_base_ids || [],
            },
        };
    },
};
