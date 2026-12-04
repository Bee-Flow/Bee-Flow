/**
 * "Ask AI" on the build screen: the builder stream over the automation's draft
 * (hooks/useBuilderStream — the draft is saved first, locked while a turn
 * streams, and the turn's drafts replace it as one undo step), plus what the
 * sheet around it keeps: whether it is open, what is typed, the model tier,
 * and how the assistant works (the web's work modes: describe / discuss /
 * approve / plan / build, remembered per automation).
 *
 * Owned by the build screen rather than the sheet, so closing the sheet
 * does not end a turn — the flow keeps changing behind it, and the sheet
 * shows the turn again when it is reopened.
 *
 * The persisted session is the conversation's memory: its transcript and
 * review state (useBuilderStream), and its last findings, which become the
 * store's builder findings when the automation has none yet — the web builder
 * seeds its validation from the same snapshot.
 */

import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import { describeError } from '@/core/api/errors';
import { useBuilderSession, useBuilderStream, type BuilderStream, type FlowDraft } from '@/features/flow-editor/hooks';
import { useWorkModePrefs } from '@/features/flow-editor/state';
import type { QuestionAnswer } from '@/shared/builder';
import { useToast } from '@/shared/ui';

import { useBuilderReview, type BuilderReviewActions } from './useBuilderReview';
import { DEFAULT_WORK_MODE, isWorkMode, turnWork } from './workModes';

/** What a send carries beside the text: the answers it gives, or the plan it approves. */
export interface AssistantSendOptions {
    answers?: QuestionAnswer[] | null;
    approvedPlanId?: string | null;
    pauseAfterStep?: boolean;
}

export interface Assistant {
    ai: BuilderStream;
    open: boolean;
    setOpen: (open: boolean) => void;
    text: string;
    setText: (text: string) => void;
    tier: string;
    setTier: (tier: string) => void;
    workMode: string;
    setWorkMode: (mode: string) => void;
    alwaysPlanLarge: boolean;
    setAlwaysPlanLarge: (on: boolean) => void;
    reviewing: BuilderReviewActions;
    send: (message?: string, options?: AssistantSendOptions) => void;
}

/** The session's last findings, as the builder's, when nothing newer is there. */
function useSessionFindings(draft: FlowDraft): void {
    const automationId = useStore(draft.store, (s) => s.automationId);
    const session = useBuilderSession(automationId);
    const last = session.data?.lastValidation ?? null;
    useEffect(() => {
        if (!last) return;
        const current = draft.store.getState().issueSources.builder;
        if (!current.errors.length && !current.warnings.length) draft.store.getState().setIssues('builder', last);
    }, [draft.store, last]);
}

const DEFAULT_PREFS = { workMode: DEFAULT_WORK_MODE, alwaysPlanLarge: true };

export function useAssistant(draft: FlowDraft): Assistant {
    const { toast } = useToast();
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    const [tier, setTier] = useState('auto');
    const automationId = useStore(draft.store, (s) => s.automationId);
    const prefs = useWorkModePrefs(automationId, DEFAULT_PREFS, isWorkMode);
    const ai = useBuilderStream(draft, { modelTier: tier });
    const reviewing = useBuilderReview(draft, ai);
    useSessionFindings(draft);
    const send = (message?: string, options: AssistantSendOptions = {}) => {
        const body = (message ?? text).trim();
        if (!body || ai.streaming || reviewing.applying) return;
        const work = turnWork({
            workMode: prefs.workMode,
            alwaysPlanLarge: prefs.alwaysPlanLarge,
            review: ai.review,
            answering: !!options.answers?.length,
            approvedPlanId: options.approvedPlanId ?? null,
            pauseAfterStep: options.pauseAfterStep,
        });
        // A card's message (an answer, an approval, a suggestion) leaves what is typed alone.
        const typed = message === undefined;
        if (typed) setText('');
        ai.send(body, { work }).catch((err: unknown) => {
            if (typed) setText(body);
            toast(describeError(err).message, 'error');
        });
    };
    return {
        ai, open, setOpen, text, setText, tier, setTier,
        workMode: prefs.workMode, setWorkMode: prefs.setWorkMode,
        alwaysPlanLarge: prefs.alwaysPlanLarge, setAlwaysPlanLarge: prefs.setAlwaysPlanLarge,
        reviewing, send,
    };
}
