/**
 * The access part of the check before publication, for making an older publication the live
 * version again (./rollback.mts): what the version that comes back gives to whom, against the live
 * version, judged as a publication is (./gate.mts): acknowledgements, and under `block` a second
 * person, who may be asked about these lines.
 */

import { buildAccessContract, compareContracts } from './accessContract.mts';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { releaseModel } from './fingerprint.mts';
import { scopeOf } from './release.mts';
import { comparable } from './gateInputs.mts';
import { askForLines, defaultGateDeps, policyOf } from './gate.mts';
import type { GateApp, GateDeps } from './gate.mts';
import { judge } from './judge.mts';
import type { Judgement } from './judge.mts';
import { mergeBooks } from './names.mts';
import type { EffectivePolicy } from './policy.mts';
import { decisionsFor, type ApprovalProof, type AskResult } from './secondPerson.mts';
import type { ApprovalDecision } from '../../stores/studioApp/releaseRead.mts';

type Obj = Record<string, unknown>;

/** What the access check of making an older publication live compares: the live version, and the one that comes back. */
export type RollbackInput = {
    app: GateApp; actorId: string; snapshotId: string;
    liveDef: unknown; liveModel: unknown; def: unknown; model: unknown; acks?: string[];
    onApproval?: (policy: EffectivePolicy, decisions: ApprovalDecision[]) => void;
};

/** A decision is about this change of live access for this audience on today's model. */
export function rollbackSubject(input: RollbackInput): string {
    const { app, liveDef, liveModel, def, model, snapshotId } = input;
    return `rollback:${hashDefinition({ snapshotId, scope: scopeOf(app), liveDef, def, liveModel: releaseModel(liveModel), model: releaseModel(model) })}`;
}

async function judgeRollback(input: RollbackInput, deps: GateDeps): Promise<{ j: Judgement; policy: EffectivePolicy; subject: string; proof: ApprovalProof }> {
    const state = await deps.reports().appState(input.app.id);
    const policy = await policyOf(input.app, null, null, state?.policy, deps);
    const before = buildAccessContract(comparable(input.liveDef ?? null), input.liveModel);
    const after = buildAccessContract(comparable(input.def), input.model);
    const contract = compareContracts(before, after);
    const subject = rollbackSubject(input);
    const proof: ApprovalProof = new Map();
    const second = policy.policy === 'block' ? await deps.secondAcks(input.app, subject, input.actorId, proof) : [];
    const j = judge({
        policy: policy.policy, exempt: false, contract, removed: [], reasons: [],
        acks: input.acks ?? [], secondAcks: second, names: mergeBooks(before.names, after.names),
    });
    return { j, policy, subject, proof };
}

/**
 * The access part of the check, for making an older publication live again (./rollback.mts): what
 * the version that comes back gives to whom, compared with the live version. A rollback that widens
 * nothing passes at once; one that widens access asks the same as a publication: acknowledgements,
 * and under `block` a second person. Null when it may go live; else the 409 the route sends.
 */
export async function rollbackAccessGate(input: RollbackInput, deps: GateDeps = defaultGateDeps()): Promise<{ status: number; body: Obj } | null> {
    const { j, policy, subject, proof } = await judgeRollback(input, deps);
    if (j.outcome === 'pass' || j.outcome === 'baseline') {
        input.onApproval?.(policy, decisionsFor(j, proof));
        return null;
    }
    return {
        status: 409,
        body: {
            code: `golive.${j.outcome}`, error: j.sentence,
            goLive: {
                outcome: j.outcome, sentence: j.sentence, sentenceMsg: j.sentenceMsg, policy,
                lines: j.lines, missingAcks: j.missingAcks, missingReasons: j.missingReasons, counts: j.counts,
                subject,
            },
        },
    };
}

/** Under `block`: asks the other builders to acknowledge `keys` of making this publication live again. */
export async function askForRollbackSecondPerson(input: RollbackInput, keys: string[], deps: GateDeps = defaultGateDeps()): Promise<AskResult> {
    const { j, subject } = await judgeRollback(input, deps);
    return askForLines({ app: input.app, actorId: input.actorId, subject, j, keys }, deps.askSecond);
}
