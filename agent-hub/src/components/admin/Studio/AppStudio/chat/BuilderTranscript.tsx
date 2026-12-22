/**
 * Studio conversation. The checklist belongs to the canvas. Here each reply
 * gets one progress line, then a short result. Approval and retry controls
 * stay attached to the request they actually affect.
 */
import { useState } from 'react';
import type { BuilderMessage } from '@/hooks/builderStream';
import type { TeamRunView } from '@/hooks/appBuilderStream/team';
import useTranslation from '@/hooks/useTranslation';
import MessageBubble from '@/components/automation/Builder/chat/MessageBubble';
import ReviewQuestions from './ReviewQuestions';
import type { BuilderQuestion } from '@/components/automation/Builder/chat/QuestionsCard';
import type { PreparedBrief } from '../creation/designBrief';
import AppBuilderActivity from './AppBuilderActivity';
import PlanCard from './PlanCard';
import TeamRunCard from './TeamRunCard';
import { ErrorItem, ScreenshotItem } from './TranscriptItems';
import type { TranscriptImage } from './TranscriptItems';
import type { ChangeActions } from './WhatChanged';
import { AssistantAnswer, TurnProgress } from './TurnMessage';
import type { ProgressProps } from './TurnMessage';
import ContextDetails from './ContextDetails';
import ReplyActions from './ReplyActions';
import { assistantText, plainLine } from './conversationCopy';
import { preparedRequest } from './preparedRequest';
import { useEditorChrome } from '../editor/EditorChromeContext';

interface BuilderTranscriptProps {
    messages: BuilderMessage[];
    running: boolean;
    busy: boolean;
    pendingPlan: unknown;
    initialBrief?: PreparedBrief;
    progress: ProgressProps;
    actions?: ChangeActions;
    onRetry: () => void;
    onApprovePlan: (plan: unknown) => void;
    onDiscussPlan: () => void;
    reviewQuestions: BuilderQuestion[] | null;
    onAnswerQuestions: (text: string) => void;
    teamPlan: TeamPlanControls;
}

interface TeamPlanControls {
    waitingTeamPlan: string | null;
    onStartTeamPlan: ((planId: string) => void) | null;
    onChangeTeamPlan: (() => void) | null;
}

/** Keep the author's own wording at the front. The full prepared instructions were
 * reviewed separately before sending. Only unwrap an exact match for both ends. */
function UserTurn({ item, brief }: { item: BuilderMessage; brief?: PreparedBrief }) {
    const { t } = useTranslation();
    if (item.content?.startsWith('Fix: ') && !plainLine(item.content)) {
        return <MessageBubble msg={{ ...item, content: t('studio_conversation.fix', 'Fix this issue') }} />;
    }
    const request = typeof item.content === 'string' ? preparedRequest(item.content, brief, t) : null;
    if (!request) return <MessageBubble msg={item} />;
    return (
        <div className="flex min-w-0 flex-col items-end gap-1">
            <MessageBubble msg={{ ...item, content: request }} />
            <span className="text-xs text-[var(--text-secondary)]">{t('studio_conversation.instructions', 'Includes your design instructions')}</span>
        </div>
    );
}

type ReplyProps = Pick<BuilderTranscriptProps, 'busy' | 'teamPlan' | 'actions'> & {
    item: BuilderMessage;
    live: boolean;
    hasCard: boolean;
    followingError?: string;
};

function AssistantTurn({ item, live, busy, teamPlan, actions, hasCard, followingError }: ReplyProps) {
    const { t } = useTranslation();
    const team = item.teamRun as TeamRunView | undefined;
    const prose = item.content === 'You stopped the build — everything built so far is saved.'
        ? t('studio_conversation.stopped', 'You stopped the build. Your progress is saved.')
        : assistantText(item.content);
    return (
        <div className="flex w-full min-w-0 flex-col gap-1.5 empty:hidden">
            {prose && <AssistantAnswer content={prose} live={live} />}
            <AppBuilderActivity
                toolCalls={item.toolCalls} running={live} busy={busy} hasAnswer={!!prose} answer={prose}
                actions={actions} explained={hasCard || !!team || followingError !== undefined}
                testOutcome={item.testOutcome} receipt={item.receipt} followingError={followingError}
            />
            {team && (
                <TeamRunCard
                    run={team} running={live} busy={busy}
                    waiting={!!team.awaiting && team.awaiting === teamPlan.waitingTeamPlan}
                    onStartPlan={teamPlan.onStartTeamPlan} onChangePlan={teamPlan.onChangeTeamPlan}
                />
            )}
            {!busy && actions && !hasCard && followingError === undefined && !team?.awaiting && <ReplyActions hasCheck={!!item.testOutcome} />}
            <ContextDetails item={item} team={team} />
        </div>
    );
}

/** The same request can be followed by a stop notice, a screenshot or a decision. */
function hasExplanation(next: BuilderMessage | undefined, latest: boolean, pane: BuilderTranscriptProps) {
    if (next?.role === 'assistant' || next?.kind === 'image') return true;
    return latest && (!!pane.pendingPlan || !!pane.reviewQuestions?.length);
}

/** Prepare a follow-up for review. Never repeat an approval or a write. */
function PrepareCorrection({ busy }: { busy: boolean }) {
    const { t } = useTranslation();
    const ask = useEditorChrome()?.askAi;
    const [prepared, setPrepared] = useState(false);
    if (!ask || prepared) return null;
    return (
        <button type="button" className="self-start px-2 min-h-8 rounded-md text-xs font-medium text-[var(--type-ai)] hover:bg-[var(--bg-tertiary)]"
            disabled={busy} onClick={() => {
                ask(t('studio_visual.correction_request', 'Please fix the part of my last request that failed. Keep the current design and existing checks. Try the change in Preview before saving. Leave stored data and access settings as they are.'));
                setPrepared(true);
            }}>
            {t('studio_visual.correction_draft', 'Draft a request to fix this')}
        </button>
    );
}

function correctionFor(item: BuilderMessage, index: number, pane: BuilderTranscriptProps) {
    if (pane.running || index !== pane.messages.length - 1) return null;
    if (pane.pendingPlan || pane.reviewQuestions?.length || pane.teamPlan.waitingTeamPlan) return null;
    const valid = item.kind === 'error' ? item.code === 'validation_failed' : item.canCorrect === true;
    return valid ? <PrepareCorrection busy={pane.busy} /> : null;
}

function TranscriptItem({ item, index, reply, pane }: { item: BuilderMessage; index: number; reply: number; pane: BuilderTranscriptProps }) {
    const { messages, running, busy, teamPlan, actions, onRetry } = pane;
    if (item.kind === 'image') return <ScreenshotItem item={item as TranscriptImage} />;
    if (item.kind === 'error') {
        return (
            <>
                <ErrorItem
                    message={item.message as string | undefined}
                    code={item.code as string | null | undefined}
                    onRetry={index === messages.length - 1 ? onRetry : null}
                    disabled={busy}
                />
                {correctionFor(item, index, pane)}
            </>
        );
    }
    if (item.role === 'user') return <UserTurn item={item} brief={pane.initialBrief} />;
    if (item.role !== 'assistant') return null;
    const latest = index === reply;
    const next = messages[index + 1];
    return (
        <>
            <AssistantTurn
                item={item} live={latest && running} busy={busy} teamPlan={teamPlan}
                actions={latest && !running ? actions : undefined}
                hasCard={hasExplanation(next, latest, pane)}
                followingError={next?.kind === 'error' ? String(next.message ?? '') : undefined}
            />
            {correctionFor(item, index, pane)}
        </>
    );
}

export default function BuilderTranscript(pane: BuilderTranscriptProps) {
    const { messages, running, busy, pendingPlan, onApprovePlan, onDiscussPlan, reviewQuestions, onAnswerQuestions } = pane;
    const { t } = useTranslation();
    const reply = messages.findLastIndex(item => item.role === 'assistant' && !item.kind);
    return (
        <>
            <div role="log" aria-label={t('studio_conversation.log', 'Messages')} aria-busy={running}
                aria-relevant="additions" className="flex min-w-0 flex-col gap-4">
                {messages.map((item, index) => (
                    <TranscriptItem key={index} item={item} index={index} reply={reply} pane={pane} />
                ))}
            </div>
            {running && !messages[reply]?.teamRun && <TurnProgress {...pane.progress} toolCalls={messages[reply]?.toolCalls} />}
            {pendingPlan ? (
                <PlanCard
                    pendingPlan={pendingPlan}
                    onBuild={onApprovePlan}
                    onDiscuss={onDiscussPlan}
                    disabled={busy}
                />
            ) : null}
            {reviewQuestions?.length && !pendingPlan ? (
                <ReviewQuestions
                    key={reviewQuestions[0].id}
                    questions={reviewQuestions}
                    busy={busy}
                    discuss={onDiscussPlan}
                    onAnswer={onAnswerQuestions}
                />
            ) : null}
        </>
    );
}
