import { Lock } from 'lucide-react';
import { tierDisplayName } from '../../licensing/tierMeta';
import { nOf } from '../../admin/Studio/KnowledgeStudio/plural';
import type { KbSource, TokenisationInfo } from '@/hooks/useChatEngine/types';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { documentCountOf } from './citationGroups';
import KbSourcesPanel from './KbSourcesPanel';
import type { ChatMessage } from './messageTypes';
import PrivacyPanel from './PrivacyPanel';

/**
 * "Details of this answer": the quiet line under an assistant message, with what there is to open behind it. The
 * caller still owns the `!simpleMode && !isUser && … && msg.content` gate and the "is there anything to show" check.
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
 * NO STEPS IN HERE. The steps of the answer are told once, by <ChatActivity/> above it: no tool count and no
 * seconds here, which counted the same calls with another filter and vanished on a reload.
 *
 * A QUIET LINE, AND ONLY A DISCLOSURE WHEN THERE IS SOMETHING TO OPEN (what was kept from the AI, the passages of
 * the knowledge base, the thinking steps). Otherwise it is the depth and the model in muted text, with no caret
 * that opens onto nothing. What was hidden from the AI stays on the line itself: it is not to be buried.
 */
interface HowIGotThisAnswerProps {
    msg: ChatMessage;
    idx: number;
    allMessages: ChatMessage[];
    hasPrivacyInfo?: boolean;
    t?: TranslateFn;
    showSources?: boolean;
}

/** The model's own name from its id: the last part of a host/vendor/model path ("vendor/model-1" → "model-1"). */
export function modelNameOf(modelId: unknown): string {
    if (typeof modelId !== 'string') return '';
    const name = modelId.slice(modelId.lastIndexOf('/') + 1).trim();
    return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

const HowIGotThisAnswer = ({ msg, idx, allMessages, hasPrivacyInfo, t: tProp, showSources = false }: HowIGotThisAnswerProps) => {
    // The caller passes `t` on. A caller that does not do so gets the hook, so that a panel never shows raw keys
    // or untranslatable English because one prop was forgotten.
    const { t: tHook } = useTranslation();
    const t = tProp || tHook;
    // A built-in depth in the person's language; a custom tier carries its own name.
    const depthName = (key: string) => tierDisplayName(t, key);
    const hasKb = showSources && (msg.kbSources?.length as number) > 0;
    const hasThinkingSteps = (msg.thinkingSteps?.length as number) > 0;
    const opens = !!hasPrivacyInfo || hasKb || hasThinkingSteps;
    const depth = msg.autoSelectedTier
        ? t('chat.msg.auto_picked', 'Auto → {tier}', { tier: depthName(msg.autoSelectedTier) })
        : msg.modelTier ? depthName(msg.modelTier) : '';
    const model = modelNameOf(msg.modelId);
    const facts = (
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[var(--text-tertiary)]">
            {/* Counts DOCUMENTS, like the chip row and the sources panel (citationGroups.ts). */}
            {hasKb && <span className="whitespace-nowrap">{nOf(t, 'chat.msg.kb_doc_count', documentCountOf(msg.kbSources as KbSource[]), '1 document', '{count} documents')}</span>}
            {depth && <span className="whitespace-nowrap" title={msg.modelId || ''}>{depth}</span>}
            {/* The model that answered, by name: the depth says how hard it thought, not which model it was. */}
            {model && <span className="whitespace-nowrap" title={t('chat_flow.answered_by', 'The AI model that wrote this answer')} data-testid="answer-model">{model}</span>}
            <PrivacyChip info={msg.tokenisationInfo as TokenisationInfo | undefined} t={t} />
        </span>
    );
    if (!opens) {
        if (!depth && !model && !((msg.tokenisationInfo?.count as number) > 0)) return null;
        return <div className="mt-2 text-[11px]" data-testid="answer-details-line">{facts}</div>;
    }
    return (
        <details className="group/reasoning mt-2 text-[11px]" data-testid="answer-details">
            <summary className="flex flex-wrap items-center gap-x-2 gap-y-1 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden text-[var(--text-secondary)]">
                <svg className="w-3 h-3 shrink-0 transition-transform group-open/reasoning:rotate-90 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                <span className="whitespace-nowrap font-medium">{t('chat_steps.answer_details', 'Details of this answer')}</span>
                {facts}
            </summary>
            <div className="mt-3 space-y-2">
                {/* Privacy protection: the PII/DLP tokenisation applied to this turn. */}
                {hasPrivacyInfo && (
                    <PrivacyPanel msg={msg} idx={idx} allMessages={allMessages} t={t} />
                )}
                {/* Reasoning is rendered by <ThinkingPanel /> above the message content. */}
                {hasThinkingSteps && (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[11px] bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
                        <span>{t('chat.msg.sequential_thinking', 'Sequential Thinking:')} <strong className="text-[var(--text-primary)]">{nOf(t, 'chat.msg.n_steps', (msg.thinkingSteps as unknown[]).length, '1 step', '{count} steps')}</strong></span>
                        <span className="opacity-40 text-[10px]">{t('chat.msg.shown_above', '↑ shown above')}</span>
                    </div>
                )}
                {hasKb && <KbSourcesPanel msg={msg} t={t} />}
            </div>
        </details>
    );
};

/**
 * In plain words: how many personal details the AI model saw only as a placeholder (this turn or earlier ones), or
 * how many placeholders were put back in this answer. Always on the line, never behind the fold.
 */
function PrivacyChip({ info, t }: { info: TokenisationInfo | undefined; t: TranslateFn }) {
    if (!info || !((info.count as number) > 0)) return null;
    const label = info.action === 'restore'
        ? t('chat_flow.tok_label_put_back', '{count} put back', { count: info.count })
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
