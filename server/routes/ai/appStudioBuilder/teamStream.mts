/**
 * App Studio Builder: a build by several AI agents at once, under a coordinator
 * (usecases/ai/appStudioBuilder/team/teamRun.mts). Mounted beside the assistant's own turn
 * (./chatStream.js) at /api/studio-apps/builder, behind the same gates.
 *
 *   POST /team/stream    one request of a team run on an existing app, as a stream of events:
 *                        { message }           what to build; the coordinator plans (or makes a
 *                                              small change itself)
 *                        { start: { planId } } start the plan that waits for the person
 *
 * Available by default, with STUDIO_APP_TEAM_BUILD_ENABLED=0 as the installation-wide off switch
 * (appStudio/teamBuildPolicy.mts). The saved session of an eligible app says Team is available
 * (./sessionSnapshot.js `team`), so the person can choose it. The assistant's ordinary turn stays
 * single-agent; it does not start a team or incur team-agent usage unless the person chooses Team.
 * When switched off, the team route answers as an address that does not exist.
 *
 * THE WORK MODE DECIDES WHETHER THE PLAN IS APPROVED FIRST (`workMode`, as for the assistant's own
 * turn). In "Describe it" and "Ask, plan, then build" the coordinator may first ask its questions
 * (the assistant's question card; the request ends at the card), then plans, and the request ends
 * with the plan waiting: it is shown and kept in the person's saved session, nothing is written
 * to the app, and the stream and the app's lease are given back. The person starts it with a
 * request of its own, or asks for a change with another message. In "Change it right away" the
 * agents start in the request that planned. "Just advise" builds nothing and takes no team.
 * STUDIO_APP_TEAM_ALWAYS_APPROVE makes every plan wait, whatever the mode.
 *
 * Everything before the stream opens is plain JSON with a status the client can branch on
 * (./teamSetup.mts lists them).
 *
 * SSE EVENTS, beside the assistant's own (builder_session, model_selected, message, context_window,
 * tool_call, draft, data_model, checkpoint, error, done: the coordinator's words and steps and
 * every saved state of the app, as in ./chatStream.js):
 *   team_started   { runId, agentTierMissing, limits: { parallel, maxAgents, fixRounds } }
 *                  `agentTierMissing`: the tier the operator named for the agents when it cannot be used here
 *   team_plan      { summary, awaiting, planId, agents: [{ id, kind, title, screens: [name], after: [id], tier }] }
 *                  `tier`: the model tier the coordinator picked for the agent (fast | thinking | pro)
 *                  `awaiting`: the plan waits for the person's start under `planId`
 *   team_agent     { id, kind, title, state, activity, steps, parts, error, screens, after, tier, tierMissing } one
 *                  agent's row, on every change; state is waiting | working | saving | done |
 *                  failed | stopped | skipped; `tier` the tier it works on, `tierMissing` the tier
 *                  picked for it that cannot be used here (it works on the person's tier)
 *   team_usage     { tokens, costCents, modelUsage, agentId, agentUsage } what the run has used so far
 *   team_checks    { round, checks: [{ id, status, count, reason? }] } after every check of the whole app
 *   team_summary   { runId, agents, finished, failed, stopped, checks, rounds, waitsForOwner, left, tokens, finalized }
 *   review_questions  the coordinator's question card, as in ./chatStream.js
 *   done           { appId, finalized, team: { runId } | null, teamPlan: { planId } | null, reviewQuestions }
 *                  `teamPlan`: the plan that waits for the person's start after this request;
 *                  `reviewQuestions`: the questions the coordinator asked before planning, or null
 *
 * The person stops a run by closing the stream: no agent starts another round, and a part that
 * was not finished is not saved. A run that lost the app's lease to another run stops the same way.
 * While a run holds the app, the assistant's own turn on that app is refused (./chatStream.js,
 * usecases/ai/appStudioBuilder/team/runLock.mts): one writer of the conversation and the app.
 *
 * HOW A REQUEST ENDS: what the assistant's own turn does at its end (the owner's version row, the
 * saved conversation), and beside it what the person's saved builder session keeps of the run:
 *   teamRun on the reply   the run as the chat showed it, so a reload shows its plan and agents again
 *   teamPlan               the plan that waits for the person's start
 *                          (usecases/ai/appStudioBuilder/team/planApproval.mts). A request that
 *                          made a plan keeps it, with the app it was made on; a request that
 *                          ran a plan (the kept one, or one that needed no approval) clears it;
 *                          any other team request leaves a waiting plan waiting.
 * The assistant's own turn (./chatStream.js) writes a session without `teamPlan`: after a change
 * by the assistant itself the plan is gone, as it was made for the app before that change.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { TEAM_WORK_MODES, teamLimits } from '../../../appStudio/teamBuildPolicy.mts';
import { runTeamBuild } from '../../../usecases/ai/appStudioBuilder/team/teamRun.mts';
import { makeTeamRunLease, TEAM_RUN_HEARTBEAT_MS } from '../../../stores/studioApp/teamRunLease.mts';
import type { TeamRunLease } from '../../../stores/studioApp/teamRunLease.mts';
import { appDb, platformReady } from '../../../stores/studioApp/platformStores.mts';
import { BUILDER_BEFORE_PLAN } from '../../../stores/studioApp/versionKinds.mts';
import { MESSAGE_TEXT, appBasis, prepareRun } from './teamSetup.mts';
import type { Draft, Ready, SessionReq } from './teamSetup.mts';
import type { TeamRunResult } from '../../../usecases/ai/appStudioBuilder/team/teamRun.mts';
import type { KeptTeamPlan } from '../../../usecases/ai/appStudioBuilder/team/planApproval.mts';
import { msg, sayMsg } from '../../../usecases/ai/appStudioBuilder/team/runMsg.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { z, worded, bodyOf, closedObject } = nodeRequire('../../../core/http/schemaParts') as {
    z: typeof import('zod').z;
    worded: (message: string) => import('zod').ZodString;
    bodyOf: (shape: Record<string, unknown>, subject?: string) => unknown;
    closedObject: (shape: Record<string, unknown>, subject?: string) => import('zod').ZodType;
};
const { requireAuth } = nodeRequire('../../../auth/permissions') as { requireAuth: RequestHandler };
const { spendLimiter } = nodeRequire('../../../utils/perUserRateLimit') as { spendLimiter: (o: { env: string; fallback: number; name: string }) => RequestHandler };
const log = nodeRequire('../../../telemetry/log') as { error: (...a: unknown[]) => void };

type Obj = Record<string, unknown>;
type Send = (event: string, data: Obj) => void;

const APP_TEXT = 'appId is the id of the app the agents build.';
const PLAN_TEXT = 'start.planId is the id of the plan that waits for your start.';
const TeamBody = bodyOf({
    // What to build, or what to change in the plan that waits. Absent on a start.
    message: worded(MESSAGE_TEXT).trim().min(1, MESSAGE_TEXT).max(20_000, MESSAGE_TEXT).optional(),
    appId: worded(APP_TEXT).min(1, APP_TEXT).max(200, APP_TEXT),
    builderSessionId: z.string({ error: 'builderSessionId must be text.' }).max(200).nullish(),
    modelTier: z.string({ error: 'modelTier is the name of a model tier.' }).max(80).optional(),
    // How the person wants the work done, as for the assistant's own turn: the modes that ask and plan first wait
    // for the person's OK before the agents start. "Just advise" builds nothing, so it takes no team.
    workMode: z.enum(TEAM_WORK_MODES, { error: () => "workMode is 'describe', 'plan' or 'build'. Just advise ('discuss') takes no team: send it to the assistant itself." }).optional(),
    // Optional editor selection for the coordinator's first planning request; server-whitelisted before it reaches any prompt.
    context: z.record(z.string(), z.unknown(), { error: () => "context is the editor's focus, an object." }).nullish(),
    // Accepted for parity with the assistant's own turn; apps carry no time semantics yet.
    timezone: z.string({ error: 'timezone is a zone name, like Europe/Amsterdam.' }).max(80).optional(),
    // Start the plan that waits, by its id. The plan itself is the one the server kept: none is taken here.
    start: closedObject({ planId: worded(PLAN_TEXT).min(1, PLAN_TEXT).max(120, PLAN_TEXT) }, 'The start of a plan').optional(),
}, 'A build with several agents');

// A team run is many model conversations at once: fewer starts per minute than a single turn.
// STUDIO_APP_TEAM_RUNS_PER_MINUTE: starts per person per minute (6; 0 = no limit).
const teamRateLimit = (): RequestHandler => spendLimiter({ env: 'STUDIO_APP_TEAM_RUNS_PER_MINUTE', fallback: 6, name: 'studio-app-team-run' });

export interface TeamRouterDeps {
    lease?: TeamRunLease;
}

interface Closing {
    ready: Ready;
    result: TeamRunResult;
    start: { startJson: string; startedBlank: boolean };
    send: Send;
}

/** The plan the session keeps after this request: the new one, none after a start, else the one that waited. */
async function planToKeep({ ready, result }: Closing): Promise<KeptTeamPlan | null> {
    const { waitingPlan, startPlan } = ready;
    // A plan that ran (the kept one, or one that needed no approval) leaves nothing waiting.
    if (startPlan || (result.snapshot.plan && !result.waitingPlan)) return null;
    if (!result.waitingPlan) return waitingPlan;
    return {
        ...result.waitingPlan,
        // What the person asked for: the first request, and every change they asked of the plan.
        request: waitingPlan ? `${waitingPlan.request}\n${ready.said}` : ready.said,
        basis: await appBasis(ready.m, ready.draftWrap),
        createdAt: new Date().toISOString(),
    };
}

/** Keep the run on the reply the conversation saved, and the plan that waits beside it. */
async function keepRun(closing: Closing, draft: Draft, kept: KeptTeamPlan | null): Promise<void> {
    const { ready, result } = closing;
    const { m, userId } = ready;
    const builder = draft.buildRole === 'builder';
    const session = builder ? await m.store.getBuilderSessionOf(draft.appId, userId) : await m.store.getBuilderSession(draft.appId, userId);
    if (!session) return;
    const messages = Array.isArray(session.messages) ? [...session.messages as Obj[]] : [];
    if (result.summary || result.snapshot.plan) {
        const last = messages[messages.length - 1];
        if (last && last.role === 'assistant') messages[messages.length - 1] = { ...last, teamRun: result.snapshot };
        else messages.push({ role: 'assistant', content: '', teamRun: result.snapshot });
    }
    const { teamPlan: _dropped, ...rest } = session;
    const next = { ...rest, messages, ...(kept ? { teamPlan: kept } : {}) };
    if (builder) await m.store.setBuilderSessionOf(draft.appId, userId, next);
    else await m.store.setBuilderSession(draft.appId, userId, next);
}

/**
 * The conversation this request adds its lines to: the one that is stored NOW. A run takes
 * minutes, and the copy read when it started may be behind (a turn that was in flight when the
 * run began, a conversation the person cleared): what was saved since then is kept, and this
 * request's lines come after it.
 */
async function conversationNow(ready: Ready, started: unknown[]): Promise<{ history: unknown[]; prior: Obj | null }> {
    const { m, draftWrap, userId, priorSnapshot } = ready;
    const read = draftWrap.buildRole === 'builder' ? m.store.getBuilderSessionOf : m.store.getBuilderSession;
    const now = await read(draftWrap.appId, userId).catch(() => priorSnapshot);
    const same = JSON.stringify(now?.messages ?? []) === JSON.stringify(priorSnapshot?.messages ?? []);
    return same ? { history: started, prior: priorSnapshot } : { history: m.history.keptHistory(now?.messages), prior: now };
}

/**
 * What the assistant's own turn does when it ends, and what the session keeps of the run.
 * Answers the plan that waits for the person's start after this request, or null.
 */
async function closeTurn(closing: Closing): Promise<KeptTeamPlan | null> {
    const { ready, result, start, send } = closing;
    const { m, draftWrap, userId } = ready;
    const { coordinator } = result;
    const turn = { ...coordinator.turn, lastFinalized: result.finalized };
    // The app as it is stored at the end, with what the coordinator's turn keeps for the next one.
    const draft: Draft = {
        ...(result.finalDraft ?? coordinator.draft), appId: draftWrap.appId, userId: draftWrap.userId, builderSessionId: draftWrap.builderSessionId,
        _todos: coordinator.draft._todos, _designBrief: coordinator.draft._designBrief,
    };
    // The app's versions are the owner's: a builder's run writes none. Nor does a request that saved nothing (a plan that waits).
    if (draftWrap.buildRole !== 'builder' && result.changed) {
        await m.versions.writeTurnEndVersion(turn, { draftWrap: draft, userId, start, failed: !!result.failed, planRan: !!result.snapshot.plan && !result.waitingPlan, send });
    }
    const { history, prior } = await conversationNow(ready, coordinator.storedHistory);
    await m.closing.persistTurnSnapshot(turn, {
        draftWrap: draft, userId, history, inboundImages: [], effectiveMessage: ready.said, proseParts: coordinator.proseParts,
        resolvedTier: ready.model.resolvedTier, approvedPlanForTurn: null, isApproval: false, priorSnapshot: prior, continuation: null, start,
    });
    const kept = await planToKeep(closing);
    await keepRun(closing, draft, kept);
    return kept;
}

async function streamRun(req: SessionReq, res: Response, lease: TeamRunLease): Promise<void> {
    // Listened for before anything is awaited: a person who leaves while the run is being prepared is noticed too.
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });
    const ready = await prepareRun(req, res, lease);
    if (!ready) return;
    const { m, userId, draftWrap, priorSnapshot, orgId, model, runId } = ready;
    if (abort.signal.aborted || res.destroyed) {
        // Nobody is there to read the run: it does not start, and the app is free again.
        await lease.release(draftWrap.appId, runId).catch(() => undefined);
        return;
    }
    const { openSse } = nodeRequire('../../../core/http/sseHelpers') as { openSse: (res: Response, o: Obj) => { send: Send; stopHeartbeat: () => void } };
    const { send, stopHeartbeat } = openSse(res, { heartbeat: true, flush: true });
    // A run that lost the app's lease (it was not kept alive, and another run took it) stops: one run per app.
    const alive = setInterval(() => {
        lease.heartbeat(draftWrap.appId, runId).then((held) => { if (!held) abort.abort(); }, () => undefined);
    }, TEAM_RUN_HEARTBEAT_MS);
    alive.unref?.();
    const { personLocale } = nodeRequire('../../../i18n/personLocale.mts') as { personLocale: (req: Request, userId: string) => Promise<string | null> };
    const { designNotesForTurn } = nodeRequire('./designBrief.mts') as { designNotesForTurn: (input: Obj) => Promise<string[]> };
    const start = m.versions.turnStartState(draftWrap.def);
    const owner = draftWrap.buildRole !== 'builder';
    const locale = await personLocale(req, userId).catch(() => null);
    try {
        send('builder_session', { sessionId: draftWrap.builderSessionId, appId: draftWrap.appId });
        send('model_selected', { modelId: model.modelId, tier: model.resolvedTier });
        const result = await runTeamBuild({
            runId, appId: draftWrap.appId, orgId, actorId: userId, role: owner ? 'owner' : 'builder', sessionId: draftWrap.builderSessionId,
            request: ready.request, locale, limits: teamLimits(), priorSnapshot, send, res, abort,
            holdsLease: () => lease.heartbeat(draftWrap.appId, runId),
            model, agentModel: ready.agentModel, agentTierMissing: ready.agentTierMissing, agentTiers: ready.agentTiers,
            approval: ready.approval, ask: ready.ask, waitingPlan: ready.waitingPlan, startPlan: ready.startPlan,
            editorContext: ready.editorContext,
            deps: {
                runBuildLoop: m.loop.runBuildLoop, loadTurnDataModel: m.setup.loadTurnDataModel, attachCrossTurnState: m.setup.attachCrossTurnState,
                designNotes: ({ profile, draftWrap: coordinatorDraft, usageTotals }) => designNotesForTurn({
                    profile, draftWrap: coordinatorDraft, approvedPlan: null, isApproval: false, priorSnapshot, ask: ready.request,
                    adapter: model.adapter, cfg: model.cfg, modelId: model.modelId, userId, usageTotals, res,
                }),
                // The state before the agents start is the owner's restore point, as before an approved plan.
                beforePlan: async (definition) => {
                    if (!owner) return;
                    const versionId = await m.store.createVersionSnapshot(draftWrap.appId, userId, definition, BUILDER_BEFORE_PLAN).catch(() => null);
                    if (versionId) send('checkpoint', { versionId, summary: BUILDER_BEFORE_PLAN });
                },
            },
        });
        // Why the coordinator could not go on, in the person's language.
        if (result.failed) send('error', { message: await sayMsg(locale, msg('coordinator_failed', { reason: result.failed })), code: 'team_coordinator_failed' });
        const waiting = await closeTurn({ ready, result, start, send });
        send('done', {
            appId: draftWrap.appId, finalized: result.finalized, team: result.summary ? { runId } : null, teamPlan: waiting ? { planId: waiting.planId } : null,
            // The questions the coordinator asked before planning: the chat shows their card, as for the assistant's own turn.
            reviewQuestions: result.questions,
        });
    } catch (e) {
        log.error('[appStudioBuilder/team] error:', e);
        send('error', { message: 'Something went wrong while the agents were building. What they finished is saved; send your message again.', code: 'internal' });
    } finally {
        clearInterval(alive);
        await lease.release(draftWrap.appId, runId).catch(() => undefined);
        stopHeartbeat();
        res.end();
    }
}

export function makeTeamRouter(deps: TeamRouterDeps = {}): Router {
    const router = express.Router();
    const lease = deps.lease ?? makeTeamRunLease(appDb, { ready: platformReady });

    router.post('/team/stream', requireAuth, teamRateLimit(), validate({ body: TeamBody }), (req: Request, res: Response) => streamRun(req, res, lease));

    return router;
}
