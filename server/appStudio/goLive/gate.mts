/**
 * goLiveGate: the check before publication, next to validateDraft in setAppAudience
 * (appStudio/appAudience.js). It compares the candidate with the last publication (the
 * published definition and the data model of its snapshot), judges with ./judge.mts, and
 * answers one of:
 *
 *   { ok: true, judgement, after }      publish; `after()` runs once the publication is written
 *                                       (report link, baseline, reasons, audit)
 *   { ok: false, status: 202, body }    the check runs: publish as soon as it is green (the
 *                                       caller's `resume` publishes when the round is green)
 *   { ok: false, status: 409, body }    what stops it: acknowledgements, reasons, a second person
 *
 * The full round starts only under `warn` and `block`, only when no report holds for the
 * fingerprint, only when nothing else is missing (no acknowledgement, reason or fix: a refused
 * publication starts nothing), and never next to a running one. Under `off` there is no round and
 * no report; the static part (access contract, dropped names, the build) holds under every policy.
 * An app that existed before this check shipped records its baseline at its first check, once,
 * asking nothing.
 *
 * THE WAITING PUBLICATION. Each app has at most one: the continuation of the newest publication
 * that was told to wait (202). It runs when the round that runs for the app ends green, whoever
 * started that round (a publication, or "Run every test"); any other end drops it. A newer answer
 * `wait` replaces it. It is kept in the database with who asked and what (`deps.waiting`,
 * ./waitingPublication.mts): the process whose round ends publishes it, and how it ended stays
 * readable from every process. A round that starts first ends one that nothing ran for.
 *
 * previewGoLive answers the same view without starting anything (the Check tab, app_inspect_impact, GET …/golive).
 */

import { createRequire } from 'node:module';
import { buildAccessContract, compareContracts, firstPublicationValues } from './accessContract.mts';
import { mergeBooks } from './names.mts';
import { publicReadLines } from './publicReads.mts';
import type { AccessContract } from './accessContract.mts';
import { namesOf } from './removedNames.mts';
import type { AppName, NameReason } from './removedNames.mts';
import type { Impact, ImpactTest } from './impact.mts';
import { tableCheckLines, type CheckLine } from './tableChecks.mts';
import { adviceOf, codeTreesOf, comparable, impactOf, liveSide, testsAtPublication } from './gateInputs.mts';
import { fingerprintOf, platformVersion, type FingerprintParts } from './fingerprint.mts';
import { ackCounts, judge } from './judge.mts';
import type { BuildState, GateLine, Judgement, RoundVerdict } from './judge.mts';
import { checkAppPolicyChange, effectivePolicy, readOrgMinimum } from './policy.mts';
import type { EffectivePolicy, Policy } from './policy.mts';
import { buildReport, removedTests, runningRound, startFullRound } from './report.mts';
import { failingNames, lacksRenderer, newestReport, roundView } from './roundView.mts';
import type { RoundRequest, RoundResult } from './report.mts';
import { askSecondPerson, secondAcks, type AskResult, type AskedLine } from './secondPerson.mts';
import type { GoLiveReportStore, GoLiveReportRow } from '../../stores/studioApp/goLiveReports.mts';
import type { CodeTrees } from '../code/goLiveInputs.mts';
import { buildStateOf, codeTreesDefault, listTestsDefault, loadModelDefault, hashOf, previousReportOf, rowCountsDefault } from './gateReaders.mts';
import { endOfRound, processWaiting, resumeAndSettle } from './waitingPublication.mts';
import { roundOfThisVersion } from './roundVersion.mts';
import type { WaitingPort } from './waitingPublication.mts';
/** The publication of the app that waits for its check, or how it ended (GET /:id/golive/waiting). */
export { waitingPublication } from './waitingPublication.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

export type GateApp = {
    id: string; userId: string; name?: string | null; organizationId?: string | null; sharedGroups?: string[] | null;
    isPublished?: boolean; publishedDefinition?: unknown; projectId?: string | null;
    /** The version of the draft that goes live (studio_app_versions.published_version). */
    definitionVersion?: number | null;
};

export type GateTest = ImpactTest & { revision: number };

export type GateDeps = {
    reports: () => Pick<GoLiveReportStore, 'saveReport' | 'reportFor' | 'getReport' | 'appState' | 'markBaseline' | 'listRemovedNames' | 'recordRemovedNames' | 'lastPublication' | 'stampPublication' | 'setPolicy'>;
    listTests: (appId: string) => Promise<GateTest[]>;
    loadModel: (appId: string, ownerId: string) => Promise<unknown>;
    orgMinimum: (orgId: string | null) => Promise<Policy | null>;
    managed: (app: GateApp) => Promise<boolean>;
    secondAcks: (app: GateApp, subject: string, actorId: string) => Promise<string[]>;
    /** The code build the draft pins, judged the way publishing judges it (../code/publishGate.mts). */
    buildState: (app: GateApp, def: unknown) => Promise<BuildState> | BuildState;
    startRound: (req: RoundRequest) => Promise<{ started: boolean; jobId: string | null; done?: Promise<void> }>;
    runningRound: (appId: string) => Promise<{ running: boolean; jobId: string | null }>;
    audit: (event: string, details: Obj, app: GateApp, actorId: string) => Promise<void>;
    platform: () => string;
    waiting: WaitingPort;
    askSecond: (app: GateApp, actorId: string, input: { subject: string; keys: string[]; codes: Record<string, number>; lines?: AskedLine[] }) => Promise<AskResult>;
    /** The files of the pinned code trees (paths and hashes) for "What changes"; without it the section says only that the code changed. */
    codeTrees?: (appId: string, refs: { before: string | null; after: string | null }) => Promise<CodeTrees>;
    /** The row count per table key (studio_app_table_stats), for the scan advice (./scanWarning.mts). */
    rowCounts?: (appId: string, ownerId: string) => Promise<Record<string, number>>;
    /** One hash over the app's test data and personas (./fixtures.mts), in the fingerprint; null without any. */
    testDataHash?: (appId: string) => Promise<string | null>;
    /** One hash over the approved screen baselines (../appTests/baselines.mts), in the fingerprint; null without any. */
    baselinesHash?: (appId: string) => Promise<string | null>;
};

export type PublishInput = {
    app: GateApp; def: unknown; actorId: string;
    sharedGroups?: string[] | null; organizationId?: string | null;
    acks?: string[]; reasons?: NameReason[];
    /** Publishes again once a round that this call started is green. */
    resume?: () => Promise<unknown>;
    /** What was asked, as plain data: kept with the waiting publication, so any server process can publish it again. */
    request?: Obj | null;
};

export type GateAnswer =
    | { ok: true; judgement: Judgement; after: () => Promise<void> }
    | { ok: false; status: number; body: Obj };

export type Context = {
    app: GateApp; def: unknown; model: unknown; tests: GateTest[]; policy: EffectivePolicy; exempt: boolean;
    beforeDef: unknown; beforeModel: unknown; before: AccessContract; after: AccessContract;
    removed: AppName[]; reasons: NameReason[]; fingerprint: string; parts: FingerprintParts;
    impact: Impact; previousReport: Obj | null;
    /** Advice lines that need nothing: a new read that scans a large table. */
    advice: GateLine[];
    checks: CheckLine[]; // how the last refresh of each model table with checks ended: its own line, not in the verdict
};

// ── Gathering ───────────────────────────────────────────────────────────────

export async function policyOf(app: GateApp, sharedGroups: string[] | null | undefined, organizationId: string | null | undefined, statePolicy: unknown, deps: GateDeps): Promise<EffectivePolicy> {
    const orgId = app.organizationId || organizationId || null;
    const groups = sharedGroups ?? app.sharedGroups ?? [];
    const shared = !!orgId || groups.length > 0;
    return effectivePolicy({ shared, managed: await deps.managed(app) }, await deps.orgMinimum(orgId), statePolicy);
}

export async function gather(input: PublishInput, deps: GateDeps): Promise<Context> {
    const { app, def } = input;
    // Compared with both sides in the same canonical form: a draft the routes did not canonicalise
    // (the tool app_inspect_impact) shows no difference the canonicaliser would make on save. The
    // fingerprint stays on the draft as it is, so a stored report keeps matching it.
    const now = comparable(def);
    const store = deps.reports();
    const [state, model, tests, stored, testData, baselines] = await Promise.all([
        store.appState(app.id), deps.loadModel(app.id, app.userId), deps.listTests(app.id), store.listRemovedNames(app.id), hashOf(deps.testDataHash, app.id),
        hashOf(deps.baselinesHash, app.id),
    ]);
    const policy = await policyOf(app, input.sharedGroups, input.organizationId, state?.policy, deps);
    const snapshot = app.publishedDefinition ? await store.lastPublication(app.id) : null;
    const beforeDef = comparable(app.publishedDefinition ?? null);
    const beforeModel = snapshot?.dataModel ?? model;
    const { fingerprint, parts } = fingerprintOf({ def, model, tests: tests.map((t) => ({ id: t.id, revision: t.revision })), testData, baselines });
    const codeTrees = await codeTreesOf(app.id, beforeDef, now, deps);
    const previousReport = await previousReportOf(snapshot?.reportId, app.id, deps);
    const impact = impactOf({ publishedDef: beforeDef ?? {}, publishedModel: beforeModel, def: now, model, tests, first: !beforeDef, ...(codeTrees ? { codeTrees } : {}) }, testsAtPublication(snapshot, previousReport));
    return {
        app, def, model, tests, policy, exempt: !!state?.preexisting && !state?.baselineAt,
        beforeDef, beforeModel, ...liveSide(beforeDef, beforeModel, now, model), after: buildAccessContract(now, model),
        reasons: [...stored, ...(input.reasons ?? [])], fingerprint, parts, impact, previousReport, checks: await tableCheckLines(app, model),
        advice: await adviceOf(app, beforeDef, now, model, { rowCounts: deps.rowCounts, data: { beforeModel, tests } }),
    };
}

// ── The round ───────────────────────────────────────────────────────────────

type Round = { verdict: RoundVerdict; report: GoLiveReportRow | null; jobId: string | null; synthetic: boolean };

/** The report that holds for the fingerprint: the newest with a verdict, so a later red run is never hidden behind an earlier green one. */
async function reportForPrint(c: Context, deps: GateDeps): Promise<GoLiveReportRow | null> {
    const store = deps.reports();
    return newestReport(await Promise.all((['passed', 'failed', 'error'] as const).map((v) => store.reportFor(c.app.id, c.fingerprint, v))));
}

/** The round of `c` and what its end does (./goLiveJob.mts too: its `stillCurrent` keeps a report only for the app as checked). */
export function roundRequest(c: Context, actorId: string, deps: GateDeps, opts: { stillCurrent?: () => Promise<boolean> } = {}): RoundRequest {
    const req: RoundRequest = {
        appId: c.app.id, ownerId: c.app.userId, fingerprint: c.fingerprint, testCount: c.tests.length, actorId, orgId: c.app.organizationId ?? null,
        revisions: new Map(c.tests.map((t) => [t.id, t.revision])),
        affected: new Set(c.impact.affected.tests.map((t) => t.id)),
        onResult: async (round: RoundResult) => {
            // No report under a fingerprint the round did not run on (`stillCurrent`: the test copy's job; ./roundVersion.mts).
            if ((opts.stillCurrent && !(await opts.stillCurrent())) || !(await roundOfThisVersion(c, round, deps))) { await req.onLost?.(); return; }
            await deps.reports().saveReport(c.app.id, {
                fingerprint: c.fingerprint, tier: 'full', verdict: round.verdict, createdBy: actorId, platformVersion: deps.platform(),
                report: buildReport({ tier: 'full', fingerprint: c.fingerprint, parts: c.parts, platformVersion: deps.platform(), round }),
            });
            // The waiting publication goes on when the round is green; any other end drops it, and says so.
            const taken = await deps.waiting.take(c.app.id);
            if (!taken) return;
            if (round.verdict === 'passed') await resumeAndSettle(c.app.id, taken);
            else await taken.settle(endOfRound(round.verdict));
        },
        // No verdict: the waiting publication ends too, unless a newer round runs now (its end decides).
        onLost: async () => {
            if ((await deps.runningRound(c.app.id)).running) return;
            await (await deps.waiting.take(c.app.id))?.settle(endOfRound('infra'));
        },
    };
    return req;
}

/** The round the verdict reads: a stored report, none needed, one running, or none yet (not_run). */
async function roundOf(c: Context, deps: GateDeps): Promise<Round | null> {
    if (c.policy.policy === 'off' || c.exempt) return null;
    const stored = await reportForPrint(c, deps);
    if (stored) return { verdict: stored.verdict, report: stored, jobId: null, synthetic: false };
    if (!c.tests.length) return { verdict: 'passed', report: null, jobId: null, synthetic: true };
    const running = await deps.runningRound(c.app.id);
    return { verdict: running.running ? 'running' : 'not_run', report: null, jobId: running.jobId, synthetic: false };
}

/** Starts a round of the app. A publication that waits while nothing ran for it ends first: no round publishes it. */
async function startRoundOf(c: Context, actorId: string, deps: GateDeps): Promise<{ started: boolean; jobId: string | null }> {
    await deps.waiting.endIfStopped?.(c.app.id);
    return deps.startRound(roundRequest(c, actorId, deps));
}

/**
 * A publication that waits: its continuation replaces the app's waiting one, and the round starts
 * when none runs. A round that ended between the look and now runs the continuation at once.
 */
async function waitForRound(c: Context, round: Round, input: PublishInput, deps: GateDeps): Promise<Round> {
    if (input.resume) await deps.waiting.set(c.app.id, input.resume, { by: input.actorId, request: input.request ?? null });
    if (round.verdict === 'not_run') {
        const started = await startRoundOf(c, input.actorId, deps);
        if (started.started) return { ...round, verdict: 'running', jobId: started.jobId };
    }
    const now = await deps.runningRound(c.app.id);
    if (now.running) return { ...round, verdict: 'running', jobId: now.jobId };
    // The round ended before the continuation was in place: its report decides now.
    if (round.verdict === 'running' && await reportForPrint(c, deps)) {
        const taken = await deps.waiting.take(c.app.id);
        if (taken) void resumeAndSettle(c.app.id, taken);
    }
    return round;
}

// ── The view ────────────────────────────────────────────────────────────────

function viewOf(c: Context, j: Judgement, round: Round | null): Obj {
    return {
        outcome: j.outcome, sentence: j.sentence, sentenceMsg: j.sentenceMsg, policy: c.policy, exempt: c.exempt,
        firstPublication: !c.beforeDef,
        lines: j.lines, missingAcks: j.missingAcks, missingReasons: j.missingReasons, counts: j.counts,
        fingerprint: c.fingerprint,
        impact: { changes: c.impact.changes, sections: c.impact.sections, typeChanges: c.impact.typeChanges, affected: c.impact.affected, dataCoverage: c.impact.dataCoverage },
        round: round ? roundView({ verdict: round.verdict, reportId: round.report?.id ?? null, jobId: round.jobId, tests: round.report?.report.tests, at: round.report?.createdAt ?? null }) : null,
        tests: c.tests.map((t) => ({ id: t.id, name: t.name, kind: t.kind, revision: t.revision })), checks: c.checks,
    };
}

async function judgeContext(c: Context, input: PublishInput, deps: GateDeps, round: Round | null): Promise<Judgement> {
    const second = c.policy.policy === 'block' ? await deps.secondAcks(c.app, c.fingerprint, input.actorId) : [];
    return judge({
        policy: c.policy.policy, exempt: c.exempt,
        contract: compareContracts(c.before, c.after), removed: c.removed, reasons: c.reasons,
        build: await deps.buildState(c.app, c.def), round: round ? { verdict: round.verdict, failing: failingNames(round.report?.report.tests), noRenderer: lacksRenderer(round.report?.report.tests) } : null,
        removedTests: round ? removedTests(c.previousReport, c.tests) : [],
        acks: input.acks ?? [], secondAcks: second, advice: c.advice,
        names: mergeBooks(c.before.names, c.after.names),
        // Nothing was live before: what goes live is one summary line with one acknowledgement.
        firstPublication: c.beforeDef ? null : firstPublicationValues(c.after),
        // A publication takes the data model changes live: under block a second person acknowledges each part.
        modelChanges: c.beforeDef ? (c.impact.sections.dataModel ?? []) : [],
        publicReads: publicReadLines(comparable(c.def), c.model, c.after, mergeBooks(c.before.names, c.after.names)),
    });
}

/** What the Check tab shows: the verdict as it stands, nothing started, nothing written. */
export async function previewGoLive(input: PublishInput, deps: GateDeps = defaultGateDeps()): Promise<Obj> {
    const c = await gather(input, deps);
    const round = await roundOf(c, deps);
    return viewOf(c, await judgeContext(c, input, deps, round), round);
}

/**
 * A full round on request (the Check tab's "Run the check"), under every policy: every test of the
 * app for the draft's fingerprint, unless one runs already. Answers whether it started.
 */
export async function requestFullRound(input: PublishInput, deps: GateDeps = defaultGateDeps()): Promise<{ started: boolean; jobId: string | null; fingerprint: string }> {
    const c = await gather(input, deps);
    const running = await deps.runningRound(c.app.id);
    if (running.running) return { started: false, jobId: running.jobId, fingerprint: c.fingerprint };
    const started = await startRoundOf(c, input.actorId, deps);
    return { started: started.started, jobId: started.jobId, fingerprint: c.fingerprint };
}

/**
 * The app's own policy, set by a person (the routes; no tool reaches it, so the AI cannot). A
 * lowering is allowed and audited; the policy in force never drops below the default and the
 * organisation's minimum.
 */
export async function setAppPolicy(app: GateApp, next: string | null, actorId: string, deps: GateDeps = defaultGateDeps()): Promise<Obj> {
    const state = await deps.reports().appState(app.id);
    const change = checkAppPolicyChange(state?.policy ?? null, next, 'person');
    if (!change.ok) return change;
    await deps.reports().setPolicy(app.id, change.to);
    await deps.audit('studio_app_golive_policy_changed', { from: change.from, to: change.to, lowered: change.lowered }, app, actorId);
    return { ok: true, policy: change.to, lowered: change.lowered };
}

/**
 * Under `block`: asks the app builders other than the actor to acknowledge `keys` of the draft as it
 * is, judged with its round (a red round and a dropped test are lines too).
 */
export async function askForSecondPerson(input: PublishInput, keys: string[], deps: GateDeps = defaultGateDeps()): Promise<AskResult> {
    const c = await gather(input, deps);
    const j = await judgeContext(c, input, deps, await roundOf(c, deps));
    return askForLines({ app: c.app, actorId: input.actorId, subject: c.fingerprint, j, keys }, deps.askSecond);
}

/** The request for a second person about the `keys` of `j` that need an acknowledgement; refused when none does. */
export async function askForLines(
    { app, actorId, subject, j, keys }: { app: GateApp; actorId: string; subject: string; j: Judgement; keys: string[] },
    ask: GateDeps['askSecond'],
): Promise<AskResult> {
    const wanted = new Set(keys);
    const asked = j.lines.filter((line) => line.need === 'ack' && wanted.has(line.key));
    if (!asked.length) {
        return { ok: false, status: 409, code: 'golive.nothing_to_ask', error: 'None of these lines needs an acknowledgement now: open the check again and ask about the lines it shows.' };
    }
    const codes: Record<string, number> = {};
    for (const line of asked) codes[line.code] = (codes[line.code] ?? 0) + 1;
    return ask(app, actorId, { subject, keys: asked.map((line) => line.key), codes, lines: asked.map((line) => ({ key: line.key, text: line.text, ...(line.msg ? { msg: line.msg } : {}) })) });
}

// ── After the publication ───────────────────────────────────────────────────

async function storedReportId(c: Context, j: Judgement, round: Round | null, input: PublishInput, deps: GateDeps): Promise<string | null> {
    if (round?.report) return round.report.id;
    if (!c.exempt && !round?.synthetic) return null;
    const tier = c.exempt ? 'baseline' : 'full';
    const row = await deps.reports().saveReport(c.app.id, {
        fingerprint: c.fingerprint, tier, verdict: 'passed', createdBy: input.actorId, platformVersion: deps.platform(),
        report: buildReport({
            tier, fingerprint: c.fingerprint, parts: c.parts, platformVersion: deps.platform(), judgement: j,
            round: { verdict: 'passed', tests: [], retried: false }, contract: c.after, names: namesOf(c.def, c.model),
        }),
    });
    return row.id;
}

function afterPublish(c: Context, j: Judgement, round: Round | null, input: PublishInput, deps: GateDeps): () => Promise<void> {
    return async () => {
        const second = c.policy.policy === 'block' ? await deps.secondAcks(c.app, c.fingerprint, input.actorId) : [];
        const store = deps.reports();
        const reportId = await storedReportId(c, j, round, input, deps);
        await store.stampPublication(c.app.id, {
            dataModel: c.model ?? {}, reportId, publishedVersion: c.app.definitionVersion ?? null,
            tests: c.tests.map((t) => ({ id: t.id, name: t.name, revision: t.revision })),
        });
        if (c.exempt) await store.markBaseline(c.app.id);
        const given = new Map((input.reasons ?? []).map((r) => [`${r.kind}:${r.name}`, r]));
        const reasons = c.removed.map((n) => given.get(`${n.kind}:${n.name}`)).filter((r): r is NameReason => !!r);
        if (reasons.length) await store.recordRemovedNames(c.app.id, reasons, input.actorId);
        await deps.audit('studio_app_golive_passed', {
            outcome: j.outcome, policy: j.policy, verdict: round?.verdict ?? null, reportId,
            codes: j.counts, acks: ackCounts(j, input.acks ?? [], second), removedNames: reasons.length,
        }, c.app, input.actorId);
    };
}

/** The check of a publication: see the header. */
export async function goLiveGate(input: PublishInput, deps: GateDeps = defaultGateDeps()): Promise<GateAnswer> {
    const c = await gather(input, deps);
    let round = await roundOf(c, deps);
    const j = await judgeContext(c, input, deps, round);
    if (j.outcome === 'pass' || j.outcome === 'baseline') {
        return { ok: true, judgement: j, after: afterPublish(c, j, round, input, deps) };
    }
    // Only a publication that lacks nothing but the round waits for it, and starts it.
    if (j.outcome === 'wait' && round) {
        round = await waitForRound(c, round, input, deps);
        return { ok: false, status: 202, body: { code: 'golive.pending', pending: true, error: j.sentence, goLive: viewOf(c, j, round) } };
    }
    return { ok: false, status: 409, body: { code: `golive.${j.outcome}`, error: j.sentence, goLive: viewOf(c, j, round) } };
}

// ── Defaults ────────────────────────────────────────────────────────────────

export function defaultGateDeps(): GateDeps {
    const reports = () => (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    return {
        reports,
        listTests: listTestsDefault,
        loadModel: loadModelDefault,
        orgMinimum: (orgId) => readOrgMinimum(orgId),
        managed: async (app) => {
            const store = nodeRequire('../../stores/studioAppStore') as { managedInfoOfApp?: (a: GateApp) => Promise<unknown> };
            return typeof store.managedInfoOfApp === 'function' ? !!(await store.managedInfoOfApp(app)) : false;
        },
        secondAcks: (app, subject, actorId) => secondAcks(app, subject, actorId),
        buildState: (app, def) => buildStateOf(app, def),
        startRound: (req) => startFullRound(req),
        runningRound: (appId) => runningRound(appId),
        audit: async (event, details, app, actorId) => {
            const audit = nodeRequire('../publicationAudit') as { auditGoLive: (e: Obj) => Promise<void> };
            await audit.auditGoLive({ event, app, actorId, details });
        },
        platform: platformVersion,
        waiting: processWaiting,
        askSecond: (app, actorId, input) => askSecondPerson(app, actorId, input),
        codeTrees: codeTreesDefault,
        rowCounts: rowCountsDefault,
        testDataHash: (appId) => (nodeRequire('./twinDeps.mts') as typeof import('./twinDeps.mts')).testDataHashOfApp(appId),
        baselinesHash: (appId) => (nodeRequire('../appTests/baselines.mts') as typeof import('../appTests/baselines.mts')).baselinesHashOfApp(appId),
    };
}
