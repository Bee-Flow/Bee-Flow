/** The final transaction checks the same inputs that produced the verdict and attaches that verdict to its snapshot. */
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import type { ReleaseGuard } from '../../stores/studioApp/releaseRead.mts';
import type { Context, GateApp, GateDeps, PublishInput, Round } from './gate.mts';
import type { Judgement } from './judge.mts';
import { ackCounts } from './judge.mts';
import { namesOf, type NameReason } from './removedNames.mts';
import { buildReport } from './report.mts';
import { releaseModel, withTestSet } from './fingerprint.mts';
import { policyNow, projectPolicyOf, releaseKeys, releaseOf, scopeOf } from './release.mts';
import { testDataHashOf } from './fixtures.mts';
import { baselinesHashOf } from '../appTests/baselines.mts';
import { lockedCodeMatches } from '../code/publishGate.mts';
import { decisionsFor, type ApprovalProof } from './secondPerson.mts';

type Current = Parameters<ReleaseGuard['verify']>[1];
type EvidenceStore = ReturnType<GateDeps['reports']>;
type Decision = { c: Context; j: Judgement; round: Round | null; input: PublishInput; deps: GateDeps; proof: ApprovalProof };

/** A second person reviews a difference from the live version. A failed test override also
 * belongs to the report they saw. A later green round can finish an already approved change. */
export function approvalSubject(c: Context, round: Round | null): string {
    const failed = round?.verdict === 'failed' || round?.verdict === 'error';
    return hashDefinition({
        release: c.fingerprint, previous: c.previousId, before: c.app.publishedDefinition ?? null, model: releaseModel(c.beforeModel),
        scope: scopeOf(c.app), failure: failed ? round.report?.id : null,
    });
}

/** A later publish, unpublish or scope change invalidates the comparisons and approvals too. */
function appState(app: GateApp) {
    return hashDefinition({
        id: app.id, owner: app.userId, scope: scopeOf(app), projectId: app.projectId ?? null,
        version: app.definitionVersion, draft: app.definition, live: !!app.isPublished, published: app.publishedDefinition ?? null,
    });
}

async function currentReport(c: Context, round: Round | null, current: Current) {
    if (!round?.report) return true;
    const latest = await current.reports.latestFullReport(c.app.id, c.fingerprint, true);
    return latest?.id === round.report.id && latest.verdict === round.report.verdict;
}

function verifyPublication({ c, j, round, proof }: Decision): ReleaseGuard['verify'] {
    const expected = appState(c.app);
    const decisions = decisionsFor(j, proof);
    return async (write, current) => {
        if (write.version !== current.app.definitionVersion || expected !== appState(current.app)) return false;
        if (current.previousId !== c.previousId || current.exempt !== c.exempt) return false;
        const scope = scopeOf(current.app, write);
        const orgId = scope.organizationId;
        if (write.organizationId !== undefined && write.organizationId !== orgId) return false;
        const project = c.release.project && projectPolicyOf(current.config, orgId);
        const now = releaseOf(write.definition, current.model, {
            scope, project, policy: policyNow(current, orgId, !!orgId || !!scope.sharedGroups.length),
            testData: testDataHashOf(current.fixtures), baselines: baselinesHashOf(current.baselines),
        });
        if (withTestSet(now.parts, current.tests).fingerprint !== c.fingerprint) return false;
        if (!await currentReport(c, round, current)) return false;
        if (!await current.audienceCurrent(scope, decisions)) return false;
        if (!project) return true;
        if (!project.enabled || await current.tree() !== c.parts.tree) return false;
        return lockedCodeMatches({
            appId: write.appId, ownerId: write.ownerId, def: write.definition, orgId,
            dataModel: current.model, store: current.code, libraryStore: current.libraries,
        }, project.packages);
    };
}

async function reportIdFor({ c, j, round, input, deps }: Decision, store: EvidenceStore) {
    if (round?.report) return round.report.id;
    if (!c.exempt && !round?.synthetic) return null;
    const tier = c.exempt ? 'baseline' : 'full';
    const row = await store.saveReport(c.app.id, {
        fingerprint: c.fingerprint, tier, verdict: 'passed', createdBy: input.actorId, platformVersion: deps.platform(),
        report: buildReport({
            tier, fingerprint: c.fingerprint, parts: c.parts, platformVersion: deps.platform(), judgement: j,
            round: { verdict: 'passed', tests: [], retried: false }, contract: c.after, names: namesOf(c.def, c.model),
        }),
    });
    return row.id;
}

async function attach(decision: Decision, store: EvidenceStore, snapshotId?: string) {
    const { c } = decision;
    const reportId = await reportIdFor(decision, store);
    const saved = await store.stampPublication(c.app.id, {
        snapshotId, dataModel: releaseModel(c.model), reportId, publishedVersion: c.app.definitionVersion ?? null,
        tests: c.tests.map((t) => ({ id: t.id, name: t.name, revision: t.revision })),
    });
    if (snapshotId && !saved) throw Error('Could not attach the release report to this publication.');
    if (c.exempt) await store.markBaseline(c.app.id);
    return reportId;
}

export function publication(decision: Decision) {
    const { c, j, round, input, deps } = decision;
    let attached: string | null | undefined;
    const guard: ReleaseGuard = {
        keys: releaseKeys(c.release.scope, c.def), verify: verifyPublication(decision),
        stamp: async (store, snapshotId) => { attached = await attach(decision, store, snapshotId); },
    };
    const after = async () => {
        const app = { ...c.app, ...c.release.scope };
        // The audit describes the passing judgement, even if a reviewer leaves after commit.
        const second = j.policy === 'block' ? j.lines.filter(l => l.need === 'ack').map(l => l.key) : [];
        const store = deps.reports();
        // An in-memory writer may have no transactional stamp.
        const reportId = attached === undefined ? await attach(decision, store) : attached;
        const given = new Map((input.reasons ?? []).map((r) => [`${r.kind}:${r.name}`, r]));
        const reasons = c.removed.map((n) => given.get(`${n.kind}:${n.name}`)).filter((r): r is NameReason => !!r);
        if (reasons.length) await store.recordRemovedNames(c.app.id, reasons, input.actorId);
        await deps.audit('studio_app_golive_passed', {
            outcome: j.outcome, policy: j.policy, verdict: round?.verdict ?? null, reportId,
            codes: j.counts, acks: ackCounts(j, input.acks ?? [], second), removedNames: reasons.length,
        }, app, input.actorId);
    };
    return { guard, after };
}
