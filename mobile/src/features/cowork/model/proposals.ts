/**
 * What Cowork proposes to change in a task's steps (GET /api/cowork/:id/proposals, server usecases/coworkProposals.mts):
 * a repair after the steps kept failing, a step that can run without AI, or a change its owner asked Bee for. Nothing
 * is applied until its owner approves it; a fixed step or a fix Cowork made by itself can be undone (the version it
 * brings back). The web's `coworkProposalModel.ts` is generated into ../mirror; `textLines` is a port of
 * `CoworkProposalDetails.tsx`, pinned by proposals.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';

import type { CoworkProposal, ProposalChange, ProposalText } from './proposalTypes';

export type { CoworkProposal, ProposalChange, ProposalReplay, ProposalText } from './proposalTypes';
export { autoFixed, madeFixed, openOffer, repairLine, replayLine } from '../mirror/coworkProposalModel';

/** The repairs and changes that wait for their owner (the fixed-step offer has its own card). */
export function openRepairs(list: readonly CoworkProposal[] | undefined): CoworkProposal[] {
    return (list ?? []).filter((p) => p.kind === 'repair' && p.status === 'open');
}

export const askedByOwner = (p: Pick<CoworkProposal, 'reasonCode'>): boolean => p.reasonCode === 'owner_request';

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
