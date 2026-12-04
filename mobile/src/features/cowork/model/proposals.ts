/**
 * What Cowork proposes to change in a task's steps (GET /api/cowork/:id/proposals, server usecases/coworkProposals.mts):
 * a repair after the steps kept failing, a step that can run without AI, or a change its owner asked Bee for. Nothing
 * is applied until its owner approves it; a fixed step or a fix Cowork made by itself can be undone (the version it
 * brings back). Ports of the web's `coworkProposalModel.ts` and `textLines` of `CoworkProposalDetails.tsx`, pinned by
 * proposals.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

export interface ProposalText {
    before: string;
    after: string;
}

export interface ProposalChange {
    id: string;
    title: string;
    change: 'added' | 'changed' | 'removed';
    text: ProposalText[];
}

export interface ProposalReplay {
    same: number;
    differs: number;
    partial: number;
}

export interface CoworkProposal {
    id: string;
    kind: 'repair' | 'fixed_step';
    reasonCode: string;
    stepTitle: string | null;
    status: 'open' | 'approved' | 'dismissed' | 'stale';
    fingerprint: string;
    decidedAt: string | null;
    changes: ProposalChange[];
    widens: string[];
    replay: ProposalReplay | null;
    undoVersion: number | null;
    /** A change its owner asked for, while open: every step as it will be once approved. */
    steps: { id: string; title: string }[];
}

/** The open fixed-step offer of a task, if there is one. */
export function openOffer(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => p.kind === 'fixed_step' && p.status === 'open') ?? null;
}

/** The newest approved fixed step that is still the plan and can be undone. */
export function madeFixed(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => p.kind === 'fixed_step' && p.status === 'approved' && p.undoVersion !== null) ?? null;
}

const AUTO_FIXES: ReadonlySet<string> = new Set(['reference_fixed', 'wiring_fixed']);

/** The newest fix Cowork made by itself that is still the plan, with its Undo. */
export function autoFixed(list: readonly CoworkProposal[] | undefined): CoworkProposal | null {
    return list?.find((p) => AUTO_FIXES.has(p.reasonCode) && p.status === 'approved' && p.undoVersion !== null) ?? null;
}

/** The repairs and changes that wait for their owner (the fixed-step offer has its own card). */
export function openRepairs(list: readonly CoworkProposal[] | undefined): CoworkProposal[] {
    return (list ?? []).filter((p) => p.kind === 'repair' && p.status === 'open');
}

export const askedByOwner = (p: Pick<CoworkProposal, 'reasonCode'>): boolean => p.reasonCode === 'owner_request';

/** Why a repair is offered, in one line. */
export function repairLine(proposal: Pick<CoworkProposal, 'reasonCode' | 'stepTitle'>, t: TranslateFn): string {
    if (proposal.reasonCode === 'reference_unresolved') return t('cowork_resolver.repair.reference', "Step '{step}' found nothing to work on. A fix is ready.", { step: proposal.stepTitle ?? '' });
    if (proposal.reasonCode === 'wiring_broken') return t('cowork_wiring.repair.wiring', "'{step}' reads from a step that does not run before it. A fix is ready.", { step: proposal.stepTitle ?? '' });
    if (proposal.reasonCode === 'goal_under_target') return t('cowork_proposals.need.goal_under', 'Stayed under its goal three times in a row. A fix is ready.');
    return t('cowork_proposals.need.failed_twice', "Failed twice at '{step}'. A fix is ready.", { step: proposal.stepTitle ?? '' });
}

const replayed = (replay: ProposalReplay): number => replay.same + replay.differs + replay.partial;

/** How the replay of a proposal on the past runs came out, in one line. */
export function replayLine(replay: ProposalReplay | null, t: TranslateFn, asked = false): string {
    if (!replay || replayed(replay) === 0) return t('cowork_proposals.replay.none', 'There were no past runs to replay it on.');
    if (asked) {
        const differs = replayed(replay) - replay.same;
        if (replayed(replay) === 1) {
            return differs
                ? t('cowork_proposals.replay.asked_one_differs', 'Tried on the last run, without sending anything: it would now come out different.')
                : t('cowork_proposals.replay.asked_one_same', 'Tried on the last run, without sending anything: it would come out the same.');
        }
        return t('cowork_proposals.replay.asked', 'Tried on the last {full} runs, without sending anything: {differs} would now come out different.', { full: replayed(replay), differs });
    }
    return t('cowork_proposals.replay.result', 'Replayed on {full} past runs: {same} the same, {differs} different.', {
        full: replayed(replay),
        same: replay.same,
        differs: replayed(replay) - replay.same,
    });
}

export interface TextLine {
    line: string;
    mark: 'same' | 'gone' | 'new';
}

/** A changed text line by line: what stays, what goes and what comes. */
export function textLines({ before, after }: ProposalText): TextLine[] {
    const was = before.split('\n');
    const now = after.split('\n');
    const kept = new Set(was.filter((line) => now.includes(line)));
    const out: TextLine[] = [];
    let i = 0;
    for (const line of now) {
        while (i < was.length && !kept.has(was[i] as string)) out.push({ line: was[i++] as string, mark: 'gone' });
        if (kept.has(line)) {
            out.push({ line, mark: 'same' });
            if (was[i] === line) i += 1;
        } else out.push({ line, mark: 'new' });
    }
    while (i < was.length) {
        if (!kept.has(was[i] as string)) out.push({ line: was[i] as string, mark: 'gone' });
        i += 1;
    }
    return out.filter((l) => l.line.trim() || l.mark === 'same');
}

const CHANGE_WORDS: Readonly<Record<ProposalChange['change'], readonly [string, string]>> = {
    added: ['cowork_proposals.change.added', 'New'],
    changed: ['cowork_proposals.change.changed', 'Changed'],
    removed: ['cowork_proposals.change.removed', 'Removed'],
};

export function changeWord(change: ProposalChange['change'], t: TranslateFn): string {
    const [key, en] = CHANGE_WORDS[change];
    return t(key, en);
}
