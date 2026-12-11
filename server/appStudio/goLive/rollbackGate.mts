/**
 * The access part of the check before publication, for making an older publication the live
 * version again (./rollback.mts): what the version that comes back gives to whom, against the live
 * version, judged as a publication is (./gate.mts): acknowledgements, and under `block` a second
 * person, who may be asked about these lines.
 */

import { buildAccessContract, compareContracts } from './accessContract.mts';
import { comparable } from './gateInputs.mts';
import { askForLines, defaultGateDeps, policyOf } from './gate.mts';
import type { GateApp, GateDeps } from './gate.mts';
import { judge } from './judge.mts';
import type { Judgement } from './judge.mts';
import { mergeBooks } from './names.mts';
import type { EffectivePolicy } from './policy.mts';
import type { AskResult } from './secondPerson.mts';

type Obj = Record<string, unknown>;

/** What the access check of making an older publication live compares: the live version, and the one that comes back. */
export type RollbackInput = {
    app: GateApp; actorId: string; snapshotId: string;
    liveDef: unknown; liveModel: unknown; def: unknown; model: unknown; acks?: string[];
};

/** The subject a second person acknowledges for making this publication live again. */
export const rollbackSubject = (snapshotId: string): string => `rollback:${snapshotId}`;

async function judgeRollback(input: RollbackInput, deps: GateDeps): Promise<{ j: Judgement; policy: EffectivePolicy; lines: number }> {
    const state = await deps.reports().appState(input.app.id);
    const policy = await policyOf(input.app, null, null, state?.policy, deps);
    const before = buildAccessContract(comparable(input.liveDef ?? null), input.liveModel);
    const after = buildAccessContract(comparable(input.def), input.model);
    const contract = compareContracts(before, after);
    const second = policy.policy === 'block' ? await deps.secondAcks(input.app, rollbackSubject(input.snapshotId), input.actorId) : [];
    const j = judge({
        policy: policy.policy, exempt: false, contract, removed: [], reasons: [],
        acks: input.acks ?? [], secondAcks: second, names: mergeBooks(before.names, after.names),
    });
    return { j, policy, lines: contract.length };
}

/**
 * The access part of the check, for making an older publication live again (./rollback.mts): what
 * the version that comes back gives to whom, compared with the live version. A rollback that widens
 * nothing passes at once; one that widens access asks the same as a publication: acknowledgements,
 * and under `block` a second person. Null when it may go live; else the 409 the route sends.
 */
export async function rollbackAccessGate(input: RollbackInput, deps: GateDeps = defaultGateDeps()): Promise<{ status: number; body: Obj } | null> {
    const { j, policy } = await judgeRollback(input, deps);
    if (j.outcome === 'pass' || j.outcome === 'baseline') return null;
    return {
        status: 409,
        body: {
            code: `golive.${j.outcome}`, error: j.sentence,
            goLive: {
                outcome: j.outcome, sentence: j.sentence, sentenceMsg: j.sentenceMsg, policy,
                lines: j.lines, missingAcks: j.missingAcks, missingReasons: j.missingReasons, counts: j.counts,
                subject: rollbackSubject(input.snapshotId),
            },
        },
    };
}

/** Under `block`: asks the other builders to acknowledge `keys` of making this publication live again. */
export async function askForRollbackSecondPerson(input: RollbackInput, keys: string[], deps: GateDeps = defaultGateDeps()): Promise<AskResult> {
    const { j } = await judgeRollback(input, deps);
    return askForLines({ app: input.app, actorId: input.actorId, subject: rollbackSubject(input.snapshotId), j, keys }, deps.askSecond);
}
