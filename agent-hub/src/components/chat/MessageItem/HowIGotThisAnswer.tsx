import { Brain, ChevronRight, Lock, TriangleAlert } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { tierDisplayName } from '../../licensing/tierMeta';
import { nOf } from '../../admin/Studio/KnowledgeStudio/plural';
import type { KbSource, SkillSummary, TokenisationInfo } from '@/hooks/useChatEngine/types';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { problemLabels } from './activityModel';
import { settledActivity, type SettledActivity } from './activitySteps';
import { documentCountOf } from './citationGroups';
import { AnswerActions } from './ChatActivity';
import KbSourcesPanel from './KbSourcesPanel';
import type { ChatMessage } from './messageTypes';
import PrivacyPanel from './PrivacyPanel';
import { actionsLabel } from './stepsPlacement';

/**
 * "How I got this answer": the light box under an assistant message. Its line carries the depth, the model, what
 * was kept from the AI and how many actions the AI took; behind it, those actions in order, what was kept from the
 * AI, and the passages of the knowledge base. The caller still owns the `!simpleMode && !isUser && … && msg.content`
 * gate and the "is there anything to show" check.
 *
 * ── `showSources` DEFAULTS TO OFF, UNLIKE ITS CALLER ────────────────
 * MessageItem defaults it to true, because inside the product the sources are
 * the answer's evidence. Here it defaults to FALSE, because this is the
 * component that actually paints internal document titles, headings, page
 * numbers and whole retrieved passages — and a future caller that forgets to
 * thread the prop should print nothing rather than everything. The expensive
 * mistake is only ever in one direction.
 *
 * It hides the count pill as well as the panel: "3 sources" already tells a
 * stranger how much of a private library sits behind the answer.
 *
 * THE ACTIONS, ONLY WHEN HANDED OVER (`withSteps`). While the answer is written its steps stand live above it
 * (<ChatActivity/>); once it is finished they move in here, so they are told once (stepsPlacement.ts decides). They
 * are the same reading and the same rows as the list above (activitySteps.settledActivity, <AnswerActions/>), so the
 * count on the line is the number of rows behind it: no second count of tool calls with another filter, and no
 * seconds. A change that was not made stands on the line too, not only behind the fold.
 *
 * A DISCLOSURE ONLY WHEN THERE IS SOMETHING TO OPEN (the actions, what was kept from the AI, the passages of the
 * knowledge base, the thinking steps). Otherwise the box carries its line without a caret that opens onto nothing.
 * What was hidden from the AI stays on the line itself: it is not to be buried.
 */
interface HowIGotThisAnswerProps {
    msg: ChatMessage;
    idx: number;
    allMessages: ChatMessage[];
    hasPrivacyInfo?: boolean;
    t?: TranslateFn;
    showSources?: boolean;
    /** The steps of the answer are shown in here, not above it (stepsPlacement.stepsInTrace). */
    withSteps?: boolean;
    sessionSkills?: SkillSummary[];
}

/** The model's own name from its id: the last part of a host/vendor/model path ("vendor/model-1" → "model-1"). */
export function modelNameOf(modelId: unknown): string {
    if (typeof modelId !== 'string') return '';
    const name = modelId.slice(modelId.lastIndexOf('/') + 1).trim();
    return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

const CHIP = 'whitespace-nowrap px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-secondary)]';

const HowIGotThisAnswer = ({ msg, idx, allMessages, hasPrivacyInfo, t: tProp, showSources = false, withSteps = false, sessionSkills = [] }: HowIGotThisAnswerProps) => {
    // The caller passes `t` on. A caller that does not do so gets the hook, so that a panel never shows raw keys
    // or untranslatable English because one prop was forgotten.
    const { t: tHook, resolvedLocale } = useTranslation();
    const t = tProp || tHook;
    const [open, setOpen] = useState(false);
    const bodyId = useId();
    const english = !resolvedLocale || resolvedLocale.toLowerCase().startsWith('en');
    const activity = withSteps ? settledActivity(msg, { t, sessionSkills, english }) : null;
    const actionCount = activity?.entries.length ?? 0;
    const hasKb = showSources && (msg.kbSources?.length as number) > 0;
    const hasThinkingSteps = (msg.thinkingSteps?.length as number) > 0;
    const opens = actionCount > 0 || !!hasPrivacyInfo || hasKb || hasThinkingSteps;
    const line = <TraceLine msg={msg} t={t} actionCount={actionCount} activity={activity} hasKb={hasKb} open={open} />;
    if (!opens && !modelNameOf(msg.modelId) && !hasDepthOrPrivacy(msg)) return null;
    return (
        <div className="mt-3 p-3 rounded-lg [background-color:rgba(0,0,0,0.018)] [border:1px_solid_rgba(0,0,0,0.05)]" data-testid="answer-trace">
            {opens ? (
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={bodyId} data-testid="answer-trace-fold"
                    className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded text-left text-xs cursor-pointer select-none [color:var(--text-primary,#000)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
                    {line}
                    <ChevronRight size={12} className={`ml-auto shrink-0 opacity-40 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
                </button>
            ) : (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs [color:var(--text-primary,#000)]">{line}</div>
            )}
            {/* Mounted while closed, as a <details> body is: what is behind the fold is in the page, only hidden. The
                action rows, each with its own detail, wait for the fold to open: a long chat has many answers. */}
            {opens && (
                <div id={bodyId} hidden={!open} className="mt-3 space-y-2" data-testid="answer-trace-body">
                    {activity && actionCount > 0 && open && (
                        <section aria-label={t('chat_file_steps.title', 'What I did')}>
                            <AnswerActions activity={activity} t={t} />
                        </section>
                    )}
                    {/* Privacy protection: the PII/DLP tokenisation applied to this turn. */}
                    {hasPrivacyInfo && <PrivacyPanel msg={msg} idx={idx} allMessages={allMessages} t={t} />}
                    {/* Reasoning is rendered by <ThinkingPanel /> above the message content. */}
                    {hasThinkingSteps && (
                        <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[11px] bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                            <span>{t('chat.msg.sequential_thinking', 'Sequential Thinking:')} <strong className="text-[var(--text-primary)]">{nOf(t, 'chat.msg.n_steps', (msg.thinkingSteps as unknown[]).length, '1 step', '{count} steps')}</strong></span>
                            <span className="opacity-40 text-[10px]">{t('chat.msg.shown_above', '↑ shown above')}</span>
                        </div>
                    )}
                    {hasKb && <KbSourcesPanel msg={msg} t={t} />}
                </div>
            )}
        </div>
    );
};

const hasDepthOrPrivacy = (msg: ChatMessage): boolean => !!(msg.autoSelectedTier || msg.modelTier || (msg.tokenisationInfo?.count as number) > 0);

interface TraceLineProps {
    msg: ChatMessage;
    t: TranslateFn;
    actionCount: number;
    activity: SettledActivity | null;
    hasKb: boolean;
    open: boolean;
}

/** The line of the box: its title, then the facts of the answer as chips, then what went wrong with the actions. */
function TraceLine({ msg, t, actionCount, activity, hasKb, open }: TraceLineProps): ReactNode {
    // A built-in depth in the person's language; a custom tier carries its own name.
    const depthName = (key: string) => tierDisplayName(t, key);
    const depth = msg.autoSelectedTier
        ? t('chat.msg.auto_picked', 'Auto → {tier}', { tier: depthName(msg.autoSelectedTier) })
        : msg.modelTier ? depthName(msg.modelTier) : '';
    const model = modelNameOf(msg.modelId);
    return (
        <>
            <Brain size={14} className="shrink-0 opacity-70" aria-hidden="true" />
            <span className="whitespace-nowrap font-medium">{t('chat.msg.how_i_got_this', 'How I got this answer')}</span>
            <span className="flex min-w-0 flex-wrap items-center gap-1.5 ml-1 text-[10px] text-[var(--text-tertiary)]">
                {actionCount > 0 && <span className={`${CHIP} font-medium`} data-testid="answer-trace-actions">{actionsLabel(actionCount, t)}</span>}
                {/* Counts DOCUMENTS, like the chip row and the sources panel (citationGroups.ts). */}
                {hasKb && <span className={`${CHIP} font-medium`}>{nOf(t, 'chat.msg.kb_doc_count', documentCountOf(msg.kbSources as KbSource[]), '1 document', '{count} documents')}</span>}
                {depth && <span className={CHIP} title={msg.modelId || ''}>{depth}</span>}
                {/* The model that answered, by name: the depth says how hard it thought, not which model it was. */}
                {model && <span className={CHIP} title={t('chat_flow.answered_by', 'The AI model that wrote this answer')} data-testid="answer-model">{model}</span>}
                <PrivacyChip info={msg.tokenisationInfo as TokenisationInfo | undefined} t={t} />
                {activity && <ActionProblems problems={activity.problems} open={open} t={t} />}
            </span>
        </>
    );
}

/** What went wrong with the actions, on the line: a change that was not made in the warning colour, and calmly that no search worked. */
function ActionProblems({ problems, open, t }: { problems: SettledActivity['problems']; open: boolean; t: TranslateFn }): ReactNode {
    const labels = problemLabels(problems, t);
    // Closed, the count alone says nothing: the first problem in plain words beside it. Open, its row says it.
    const reason = labels.length > 0 && !open ? problems.lines[0] : '';
    return (
        <>
            {/* No search worked, so the answer did not come from the web: said calmly, not as a warning. */}
            {problems.noSearch && (
                <span className="whitespace-nowrap" data-testid="answer-trace-no-search">{t('chat_steps.problem.no_search', 'Could not search the internet')}</span>
            )}
            {labels.length > 0 && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[var(--warning)]" data-testid="answer-trace-problems">
                    <TriangleAlert size={11} aria-hidden="true" />
                    {labels.join(' · ')}
                </span>
            )}
            {reason && <span className="min-w-0 truncate" title={reason} data-testid="answer-trace-failed-reason">{reason}</span>}
        </>
    );
}

/**
 * In plain words: how many personal details the AI model saw only as a placeholder (this turn or earlier ones), or
 * how many placeholders were put back in this answer. Always on the line, never behind the fold.
 */
function PrivacyChip({ info, t }: { info: TokenisationInfo | undefined; t: TranslateFn }) {
    if (!info || !((info.count as number) > 0)) return null;
    const label = info.action === 'restore'
        ? t('chat_flow.tok_label_put_back', '{count} put back', { count: info.count })
        : info.action === 'protected'
            ? t('privacy.action_protected', 'Privacy active')
            : t('chat_flow.tok_label_hidden', '{count} hidden from the AI', { count: info.count });
    const why = info.action === 'restore'
        ? t('chat_flow.tok_why_restored', 'The AI model wrote placeholders in this answer. Bee put the real values back before showing it.')
        : info.action === 'protected'
            ? t('chat_flow.tok_why_protected', 'This chat holds personal details, such as a name, that the AI model only sees as a placeholder. You always see the real value.')
            : t('chat_flow.tok_why_redacted', 'Bee replaced personal details in your message with a placeholder before it went to the AI model, and put the real value back in the answer.');
    return (
        <span className="whitespace-nowrap px-1.5 py-0.5 rounded-full font-medium inline-flex items-center gap-1 [background:rgba(59,130,246,0.10)] [color:rgb(29,78,216)]" title={why} data-testid="answer-privacy-chip">
            <Lock size={10} aria-hidden="true" /> {label}
        </span>
    );
}

export default HowIGotThisAnswer;
