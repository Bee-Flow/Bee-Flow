/**
 * What a turn leaves for the person under the conversation — the web's
 * AssistantColumn foot: the questions card (and while it is open, nothing
 * else about the plan), the plan in the chat with its review sheet, and the
 * preview of a staged change. The pieces are @/shared/builder's; this file
 * wires them to the automation's assistant: answers and approvals are sent
 * as turns, a comment on a plan line goes into the composer, and Apply /
 * Discard / reject go through useBuilderReview.
 *
 * The review opens by itself when a plan arrives that waits for the person,
 * and closes once it is built, as on the web.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { awaitsReview, PlanInlineCard, PlanReviewSheet, ProposalCard, QuestionsCard, type PlanSectionKey } from '@/shared/builder';

import { proposalView } from './proposalModel';
import type { Assistant } from './useAssistant';

/** Open the review when a plan starts waiting, close it once built (the web's BuildTab / useCloseReviewWhenBuilt). */
function useReviewOpen(planKey: string, waiting: boolean, built: boolean) {
    const [open, setOpen] = useState(waiting);
    const [seen, setSeen] = useState(planKey);
    if (seen !== planKey) {
        setSeen(planKey);
        if (waiting) setOpen(true);
        else if (built) setOpen(false);
    }
    return [open, setOpen] as const;
}

export function ReviewCards({ assistant }: { assistant: Assistant }) {
    const t = useTranslation();
    const { ai, reviewing } = assistant;
    const { plan, questions, proposal } = ai.review;
    const [reviewOpen, setReviewOpen] = useReviewOpen(`${plan?.id ?? ''}|${plan?.status ?? ''}`, awaitsReview(plan), plan?.status === 'built');
    const approve = (pauseAfterStep: boolean) => {
        setReviewOpen(false);
        assistant.send(t('automations.assistant.approved_prompt', 'I approve this plan. Build it and report any deviations.'), { approvedPlanId: plan?.id ?? null, pauseAfterStep });
    };
    const comment = (section: PlanSectionKey, index: number, line: string) => {
        setReviewOpen(false);
        assistant.setWorkMode('plan');
        assistant.setText(t('automations.assistant.plan_comment_prompt', 'Comment on plan v{version}, {section} {n}: "{line}" — ', { version: plan?.version ?? '', section, n: index + 1, line }));
    };
    return (
        <>
            <QuestionsCard key={questions?.[0]?.id ?? 'questions'} questions={questions} onAnswer={(text, answers) => assistant.send(text, { answers })} />
            {!questions?.length ? <PlanInlineCard plan={plan} running={ai.streaming} onOpen={() => setReviewOpen(true)} onApprove={approve} /> : null}
            {proposal?.definition ? (
                <ProposalCard
                    key={proposal.id ?? 'preview'}
                    proposal={proposalView(proposal, t)}
                    running={ai.streaming}
                    applying={reviewing.applying}
                    onApply={(excluded) => void reviewing.applyProposal(excluded)}
                    onDiscard={() => void reviewing.discardProposal()}
                />
            ) : null}
            <PlanReviewSheet
                visible={reviewOpen && !!plan}
                plan={plan}
                running={ai.streaming}
                onClose={() => setReviewOpen(false)}
                onApprove={approve}
                onReject={() => void reviewing.rejectPlan()}
                onComment={comment}
            />
        </>
    );
}
