// GENERATED from agent-hub/src/components/cowork/coworkProposalModel.ts by scripts/gen-shared-mirror.mjs — do not edit
// The words and choices of Cowork's own proposals (../../api/coworkProposals.ts): which one shows where, and what it
// says. A repair is a need (the item's "Needs you" strip); a fixed-step offer is not (a quiet line on the Plan tab).
import type { TranslateFn } from '@/core/i18n';
import type { CoworkProposal, ProposalReplay } from '@/features/cowork/model/proposalTypes';

/** The open fixed-step offer of an item, if there is one. */
export function openOffer(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => p.kind === 'fixed_step' && p.status === 'open') ?? null;
}

/** The newest approved fixed step that is still the plan and can be undone. */
export function madeFixed(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => p.kind === 'fixed_step' && p.status === 'approved' && p.undoVersion !== null) ?? null;
}

/** What Cowork fixes by itself: a reference, or the order of the steps (server core/cowork/repairs/autoResolve.mts). */
const AUTO_FIXES: ReadonlySet<string> = new Set(['reference_fixed', 'wiring_fixed']);

/** The newest fix Cowork made by itself that is still the plan, with its Undo. */
export function autoFixed(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => AUTO_FIXES.has(p.reasonCode) && p.status === 'approved' && p.undoVersion !== null) ?? null;
}

/** Why a repair is offered, in one line. */
export function repairLine(proposal: Pick<CoworkProposal, 'reasonCode' | 'stepTitle'>, t: TranslateFn): string {
    if (proposal.reasonCode === 'reference_unresolved') return t('cowork_resolver.repair.reference', "Step '{step}' found nothing to work on. A fix is ready.", { step: proposal.stepTitle ?? '' });
    if (proposal.reasonCode === 'wiring_broken') return t('cowork_wiring.repair.wiring', "'{step}' reads from a step that does not run before it. A fix is ready.", { step: proposal.stepTitle ?? '' });
    if (proposal.reasonCode === 'goal_under_target') return t('cowork_proposals.need.goal_under', 'Stayed under its goal three times in a row. A fix is ready.');
    return t('cowork_proposals.need.failed_twice', "Failed twice at '{step}'. A fix is ready.", { step: proposal.stepTitle ?? '' });
}

/** The past runs a replay replayed (those it could not replay left out). */
const replayed = (replay: ProposalReplay): number => replay.same + replay.differs + replay.partial;

/**
 * How the replay of a proposal came out, in one line. For a change its owner asked for (`asked`) a different outcome is
 * what they asked for, so the line says what was tried and how many would now come out different, nothing more.
 */
export function replayLine(replay: ProposalReplay | null, t: TranslateFn, asked = false): string {
    if (!replay || replayed(replay) === 0) return t('cowork_proposals.replay.none', 'There were no past runs to replay it on.');
    if (asked) {
        const differs = replayed(replay) - replay.same;
        if (replayed(replay) === 1) {
            return differs ? t('cowork_proposals.replay.asked_one_differs', 'Tried on the last run, without sending anything: it would now come out different.')
                : t('cowork_proposals.replay.asked_one_same', 'Tried on the last run, without sending anything: it would come out the same.');
        }
        return t('cowork_proposals.replay.asked', 'Tried on the last {full} runs, without sending anything: {differs} would now come out different.', { full: replayed(replay), differs });
    }
    return t('cowork_proposals.replay.result', 'Replayed on {full} past runs: {same} the same, {differs} different.', {
        full: replayed(replay), same: replay.same, differs: replayed(replay) - replay.same,
    });
}
