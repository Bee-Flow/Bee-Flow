'use strict';
/**
 * The set-up of the team run tests (./teamStream*.test.js): an organisation with an owner and a
 * builder on PGlite (testUtils/studioAppBuilders.js), the real routers behind their real gates, and
 * a scripted model. Only the model's side is swapped: the adapter and the model choice, on their
 * modules, before the route loads.
 *
 * A script belongs to ONE agent. The model call of an agent is recognised by a sentence of its
 * team note (the coordinator's, or "YOUR PART: <title>"), so agents that work at the same moment
 * each read their own script:
 *
 *   const kit = useTeamKit();
 *   kit.play(COORDINATOR, call('app_plan_team', plan), say('Three agents build it.'));
 *   kit.play(part('Orders'), call('app_add_section', (ctx) => ({ screenId: ctx.screen('Orders'), name: 'Open orders' })));
 *
 * A step is `(onEvent, ctx) => void | Promise`: an async step holds its agent until the test lets it go.
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_APP_DESIGN_BRIEF = 'off';
// A test file starts more runs in a minute than a person does.
process.env.STUDIO_APP_TEAM_RUNS_PER_MINUTE = '0';

const express = require('express');
const { useBuilderOrg, OWNER, BUILDER, OUTSIDER } = require('../../../testUtils/studioAppBuilders');

const COORDINATOR = 'You are the COORDINATOR of a run';
const COORDINATOR_FIX = 'You are the COORDINATOR. The agents of this run';
const part = (/** @type {string} */ title) => `YOUR PART: ${title}`;
const USAGE = { prompt_tokens: 10, completion_tokens: 5 };

let callSeq = 0;
/** A model round that calls one tool; `input` may read the agent's prompt (`ctx`). */
const call = (/** @type {string} */ name, /** @type {unknown} */ input) => async (/** @type {(type: string, data: unknown) => void} */ onEvent, /** @type {StepCtx} */ ctx) => {
    onEvent('tool_use', { id: `c${callSeq += 1}`, name, input: typeof input === 'function' ? input(ctx) : input });
    onEvent('done', USAGE);
};
/**
 * A model round that puts a text into the section the agent's previous call made: a planned screen
 * holds a component, so its agent has built it (an agent that leaves its screens empty is not finished).
 */
const fill = (/** @type {string} */ words = 'Built by its agent') => call('app_add_components', (/** @type {StepCtx} */ ctx) => ({
    parentId: /** @type {{ sectionId?: string } | null} */ (lastToolResult(ctx))?.sectionId ?? 'no section made in the previous call',
    components: [{ type: 'text', props: { text: words } }],
}));
/** A model round that ends the agent's work with a sentence. */
const say = (/** @type {string} */ text) => async (/** @type {(type: string, data: unknown) => void} */ onEvent) => { onEvent('text', { text }); onEvent('done', USAGE); };
/** A step that first waits for `gate`, then runs `step`. */
const after = (/** @type {Promise<unknown>} */ gate, /** @type {Step} */ step) => async (/** @type {(type: string, data: unknown) => void} */ onEvent, /** @type {StepCtx} */ ctx) => { await gate; await step(onEvent, ctx); };

/** A model round that never answers: it ends when the run is stopped, as a provider's call does. */
const untilStopped = (/** @type {() => void} */ started) => async (/** @type {unknown} */ _onEvent, /** @type {StepCtx} */ ctx) => {
    started();
    await new Promise((resolve) => ctx.signal?.addEventListener('abort', resolve, { once: true }));
    throw Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
};

/** A promise with its resolver, for a step the test holds. */
function gate() {
    /** @type {(v?: unknown) => void} */
    let open = () => undefined;
    const waiting = new Promise((resolve) => { open = resolve; });
    return { waiting, open };
}

/** The SSE events of one stream. */
function eventsOf(/** @type {string} */ text) {
    return text.split('\n\n').map((block) => {
        const ev = /^event: (.+)$/m.exec(block);
        const data = /^data: (.+)$/m.exec(block);
        return ev && data ? { event: ev[1], data: JSON.parse(data[1]) } : null;
    }).filter((e) => e !== null);
}

function useTeamKit() {
    const org = useBuilderOrg();
    /** @type {Map<string, Step[]>} */
    const scripts = new Map();
    /** @type {Array<{ who: string, model: string, text: string, tools: string[] }>} */
    const seen = [];
    // The model of each tier this installation has: the person's own choice ("auto", resolved as thinking) and the lighter "fast".
    /** @type {Record<string, string | null>} */
    const tierModels = { auto: 'scripted-model', fast: 'scripted-light' };
    const flight = { now: 0, most: 0 };

    // The model's side only: the scripted adapter, and the model choice that names it.
    require('../../../core/providers').getAdapter = () => ({
        supportsVision: () => false,
        async stream(/** @type {unknown} */ _key, /** @type {unknown} */ _url, /** @type {string} */ model, /** @type {unknown[]} */ messages, /** @type {{ tools?: Array<{ function: { name: string } }>, signal?: AbortSignal }} */ options, /** @type {(type: string, data: unknown) => void} */ onEvent) {
            const text = JSON.stringify(messages);
            // The fix note of the coordinator names it too: the longer sentence first.
            const who = [COORDINATOR_FIX, ...scripts.keys()].find((k) => text.includes(k)) ?? (text.includes(COORDINATOR) ? COORDINATOR : '?');
            seen.push({ who, model, text, tools: (options.tools || []).map((t) => t.function.name) });
            flight.now += 1;
            flight.most = Math.max(flight.most, flight.now);
            try {
                const step = scripts.get(who)?.shift() ?? say('Done.');
                await step(onEvent, {
                    text,
                    // The stop of the run, as a model call gets it.
                    signal: options.signal,
                    // The id of a screen as the agent's note names it: the screen "Orders" (scr_…).
                    screen: (name) => (new RegExp(`the screen \\\\"${name}\\\\" \\((scr_[A-Za-z0-9_]+)\\)`).exec(text) || [])[1] || `no screen ${name} in the note`,
                    // Any screen of the run by name, from the list of the other parts.
                    otherScreen: (name) => (new RegExp(`\\\\"${name}\\\\" \\((scr_[A-Za-z0-9_]+)\\)`).exec(text) || [])[1] || `no screen ${name} in the note`,
                });
            } finally {
                flight.now -= 1;
            }
        },
    });
    require('../../../stores/automationStore').getAutomationsForUser = async (/** @type {string} */ userId) => (userId === OWNER.id
        ? [{ id: 'auto_owner', title: 'Owner flow', isActive: true, definition: { trigger: { kind: 'manual' } } }] : []);
    // The builder's own tier resolution, scripted: a tier this installation has no model for is refused,
    // and one set to null has no model of its own and runs on the installation's default model.
    require('../../../usecases/ai/appStudioBuilder/modelSelection').resolveBuilderModel = async (/** @type {{ modelTier?: string }} */ { modelTier = 'auto' }) => {
        if (!(modelTier in tierModels)) return { error: `No model configured for tier ${modelTier}`, code: 'model_unavailable' };
        const own = tierModels[modelTier];
        return { resolvedTier: modelTier === 'auto' ? 'thinking' : modelTier, modelId: own ?? 'scripted-default', tier: own ? { modelId: own } : {}, cfg: { providerType: 'mock', url: '', apiKey: 'k' } };
    };

    /** @type {ReturnType<typeof org.serve>} */
    let api;
    /** @type {ReturnType<typeof org.serve>} */
    let builderApi;
    const released = { waiting: Promise.resolve(/** @type {unknown} */ (undefined)), open: () => undefined };
    // What a test does to the app's lease: `lost` (another run took the app), `beforeAcquire` (the run's set-up waits here).
    /** @type {{ lost: boolean, beforeAcquire: Promise<unknown> | null }} */
    const leaseState = { lost: false, beforeAcquire: null };

    return {
        org, seen, flight, tierModels, lease: leaseState,
        /** The script of one agent, by the sentence of its note. */
        play(/** @type {string} */ who, /** @type {Step[]} */ ...steps) { scripts.set(who, steps); },
        reset() { scripts.clear(); seen.length = 0; flight.now = 0; flight.most = 0; leaseState.lost = false; leaseState.beforeAcquire = null; },
        /** Make an app of the owner with two tables, add the builder to it, and serve the routers. */
        async setup() {
            const appId = await org.setup({ definition: { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } });
            await require('../../../stores/studioAppDataStore').saveDataModel(appId, OWNER.id, require('../../../appStudio/dataModel').canonicalizeDataModel({
                roles: [], roleMapping: { default: 'app', byGroup: {} },
                tables: [{ id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [{ id: 'fld_title', key: 'title', type: 'text' }] }],
            }).model);
            api = org.serve(require('../../studioApps'));
            await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER.id } });
            // The app's lease, with a signal for the test when a run has given it back.
            const { makeTeamRunLease } = require('../../../stores/studioApp/teamRunLease.mts');
            const { appDb, platformReady } = require('../../../stores/studioApp/platformStores.mts');
            const lease = makeTeamRunLease(appDb, { ready: platformReady });
            const mount = express.Router();
            // The team router with the signalling lease first; the builder's whole router (its own team router included) behind it.
            mount.use('/builder', require('./teamStream.mts').makeTeamRouter({
                lease: {
                    ...lease,
                    acquire: async (/** @type {string} */ id, /** @type {string} */ runId) => { if (leaseState.beforeAcquire) await leaseState.beforeAcquire; return lease.acquire(id, runId); },
                    heartbeat: async (/** @type {string} */ id, /** @type {string} */ runId) => (leaseState.lost ? false : lease.heartbeat(id, runId)),
                    release: async (/** @type {string} */ id, /** @type {string} */ runId) => { await lease.release(id, runId); released.open(); },
                },
            }));
            mount.use('/builder', require('../appStudioBuilder'));
            builderApi = org.serve(mount);
            return appId;
        },
        /** One team run to its end: the response with its events. */
        /** One request of a team run. `workMode`: how the person wants the work done; "build" (the plan starts at once) unless a test says otherwise. */
        async run(/** @type {string} */ appId, /** @type {string} */ message, /** @type {{ user?: Record<string, unknown>, signal?: AbortSignal, workMode?: string | null, context?: unknown }} */ { user = OWNER, signal, workMode = 'build', context } = {}) {
            const res = await builderApi.call('POST', '/api/studio-apps/builder/team/stream', { user, body: { appId, message, ...(workMode ? { workMode } : {}), ...(context === undefined ? {} : { context }) }, signal });
            return { ...res, events: res.status === 200 ? eventsOf(res.text) : [] };
        },
        /** Start the plan that waits, by its id; `extra` is sent beside it as a client would. */
        async start(/** @type {string} */ appId, /** @type {string} */ planId, /** @type {{ user?: Record<string, unknown>, extra?: Record<string, unknown>, context?: unknown }} */ { user = OWNER, extra = {}, context } = {}) {
            const res = await builderApi.call('POST', '/api/studio-apps/builder/team/stream', { user, body: { appId, start: { planId, ...extra }, ...(context === undefined ? {} : { context }) } });
            return { ...res, events: res.status === 200 ? eventsOf(res.text) : [] };
        },
        /** The saved builder session of a person on the app. */
        async session(/** @type {string} */ appId, /** @type {Record<string, unknown>} */ user = OWNER) {
            return (await builderApi.call('GET', `/api/studio-apps/builder/session/${appId}`, { user })).body.snapshot;
        },
        /** Resolves when the next run has given the app's lease back: the run has ended on the server. */
        untilReleased() {
            const g = gate();
            released.waiting = g.waiting;
            released.open = g.open;
            return g.waiting;
        },
        call: (/** @type {string} */ method, /** @type {string} */ url, /** @type {Record<string, unknown>} */ opts) => builderApi.call(method, url, opts),
        studio: (/** @type {string} */ method, /** @type {string} */ url, /** @type {Record<string, unknown>} */ opts) => api.call(method, url, opts),
        app: (/** @type {string} */ appId) => require('../../../stores/studioAppStore').getStudioApp(appId),
        close: () => org.close(),
    };
}

/** What the agent's last tool call answered, as the model of this round read it; null before its first call. */
function lastToolResult(/** @type {{ text: string }} */ round) {
    const tools = JSON.parse(round.text).filter((/** @type {{ role: string }} */ m) => m.role === 'tool');
    if (!tools.length) return null;
    try { return JSON.parse(tools[tools.length - 1].content); } catch { return { text: tools[tools.length - 1].content }; }
}

/** The screen of an app by its name. */
function screenOf(/** @type {{ definition: { screens: Array<{ name: string, sections?: Array<{ name?: string }> }> } }} */ app, /** @type {string} */ name) {
    return app.definition.screens.find((s) => s.name === name);
}

/** The names of the sections of a screen (the marks the scripted agents leave). */
function sectionNames(/** @type {ReturnType<typeof screenOf>} */ screen) {
    return (screen?.sections || []).map((s) => s.name).filter(Boolean);
}

module.exports = { useTeamKit, call, fill, say, after, untilStopped, gate, eventsOf, part, screenOf, sectionNames, lastToolResult, COORDINATOR, COORDINATOR_FIX, OWNER, BUILDER, OUTSIDER };

/**
 * @typedef {{ text: string, signal?: AbortSignal, screen: (name: string) => string, otherScreen: (name: string) => string }} StepCtx
 * @typedef {(onEvent: (type: string, data: unknown) => void, ctx: StepCtx) => unknown} Step
 */
