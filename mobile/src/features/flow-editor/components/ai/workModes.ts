/**
 * The automations assistant's work modes and what a turn sends with them —
 * ports of the web's WORK_MODES (Builder/chat/WorkModePicker.tsx), the send
 * rules of Builder/builderSend.ts and editsBesideLiveVersion
 * (build/workingCopyNote.ts). Pinned by workModes.lockstep.test.ts.
 *
 * The ids are what is stored and sent; the words are
 * `automations.assistant.mode.<key>` and `…_hint`.
 */

import type { BuilderReview, BuilderWorkInput } from '@/features/flow-editor/api';
import { liveStateOf, type LiveRow } from '@/features/flow-editor/components/build/liveState';
import { followUpPlanId, type WorkMode } from '@/shared/builder';

export const WORK_MODE_KEY_PREFIX = 'automations.assistant.mode';

export const WORK_MODES: readonly WorkMode[] = [
    { id: 'describe', icon: 'MessageSquareText', key: 'describe', en: 'Describe it', hintEn: 'Tell me what should happen, in your own words. I ask a few questions, write a plan, build it, test it and hand it over.' },
    { id: 'discuss', icon: 'MessageCircleQuestion', key: 'advise', en: 'Just advise', hintEn: 'Answers and gives advice. Leaves the automation as it is.' },
    { id: 'approve', icon: 'Hand', key: 'show_first', en: 'Show me before changing', hintEn: 'Shows each change first. You decide whether to make it.' },
    { id: 'plan', icon: 'ListChecks', key: 'ask_plan', en: 'Ask, plan, then build', hintEn: 'Asks a few questions, writes a plan in plain words, and builds after your OK.' },
    { id: 'build', icon: 'Hammer', key: 'right_away', en: 'Change it right away', hintEn: 'Changes the steps straight away. You can undo that. A table it creates stays.' },
];

export const DEFAULT_WORK_MODE = 'approve';

export const isWorkMode = (id: unknown): id is string => typeof id === 'string' && WORK_MODES.some((m) => m.id === id);

export interface TurnWorkArgs {
    workMode: string;
    alwaysPlanLarge: boolean;
    review: BuilderReview;
    /** Set when the message answers the builder's questions. */
    answering?: boolean;
    /** The plan the person just approved with a button. */
    approvedPlanId?: string | null;
    pauseAfterStep?: boolean;
}

/**
 * The work-mode keys of one turn. Until an approved plan is built every
 * message continues it, and goes out as 'plan' — except in 'describe', whose
 * everyday words the server keeps for the build it approved.
 */
export function turnWork({ workMode, alwaysPlanLarge, review, answering = false, approvedPlanId = null, pauseAfterStep }: TurnWorkArgs): BuilderWorkInput {
    const planId = approvedPlanId || followUpPlanId({ plan: review.plan, questionsPlanId: review.questionsPlanId, answering });
    return {
        workMode: planId && workMode !== 'describe' ? 'plan' : workMode,
        approvedPlanId: planId,
        alwaysPlanLarge: !!alwaysPlanLarge,
        pauseAfterStep: pauseAfterStep ?? (!!planId && !!review.plan?.pauseAfterStep),
        selectedStepId: null,
    };
}

/** The assistant's changes land beside a version runs are using: switched on with a live version. */
export function editsBesideLiveVersion(row: LiveRow | null | undefined): boolean {
    return !!row && liveStateOf(row).kind === 'live';
}
