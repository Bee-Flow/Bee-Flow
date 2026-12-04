import { Bot, Clock, Cpu, MessageSquare, Repeat, User } from 'lucide-react';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { fmtDuration, shortModel } from '../format';
import type { SnapshotMessage } from './qualityModel';

const CHIP = cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] px-1.5 py-px font-medium', TEXT_XS);
const MAX_CHARS = 800;

interface MessageProps {
    msg: SnapshotMessage;
    /** The model of the previous assistant turn, to flag a switch. */
    prevModel: string | null;
}

function ModelChip({ model, prevModel }: { model: string; prevModel: string | null }) {
    const { t } = useTranslation();
    const switched = !!prevModel && model !== prevModel;
    return (
        <span
            className={`${CHIP} ${switched ? 'bg-[var(--ui-warning-soft)] text-[var(--ui-text)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]'}`}
            title={switched ? `${t('org.feedback_model_switched', 'Model switched from previous turn')}: ${prevModel} → ${model}` : model}
        >
            {switched ? <Repeat className="size-3" aria-hidden="true" /> : <Cpu className="size-3" aria-hidden="true" />}
            {shortModel(model)}
        </span>
    );
}

function Message({ msg, prevModel }: MessageProps) {
    const { t } = useTranslation();
    const isUser = msg.role === 'user';
    const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
    if (!content || content.trim().length === 0) return null;
    const text = content.length > MAX_CHARS ? `${content.slice(0, MAX_CHARS)}…` : content;
    const duration = isUser ? null : fmtDuration(msg.duration_ms, { invalid: null });
    const model = isUser ? null : (msg.model || null);
    return (
        <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-[var(--ui-radius-lg)] px-3 py-2 ${isUser ? 'bg-[var(--ui-bg-selected)]' : 'border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]'}`}>
                <div className={cx('mb-1 flex flex-wrap items-center gap-1.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {isUser ? <User className="size-3" aria-hidden="true" /> : <Bot className="size-3" aria-hidden="true" />}
                    <span>{isUser ? t('org.feedback_role_user', 'User') : t('org.feedback_role_ai', 'AI')}</span>
                    {model && <ModelChip model={model} prevModel={prevModel} />}
                    {duration && (
                        <span className={`${CHIP} bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]`} title={t('org.feedback_response_time', 'Response time')}>
                            <Clock className="size-3" aria-hidden="true" />{duration}
                        </span>
                    )}
                </div>
                <div className={cx('prose prose-sm dark:prose-invert max-w-none break-words text-[var(--ui-text)]', TEXT_MD)}>
                    {isUser ? <span className="whitespace-pre-wrap">{text}</span> : <MarkdownRenderer content={text} />}
                </div>
            </div>
        </div>
    );
}

/** For each message, the model of the assistant turn before it (null before the first). */
function previousModels(snapshot: SnapshotMessage[]): (string | null)[] {
    const out: (string | null)[] = [];
    let prev: string | null = null;
    for (const msg of snapshot) {
        out.push(prev);
        if (msg.role !== 'user' && msg.model) prev = msg.model;
    }
    return out;
}

export interface ConversationViewerProps {
    snapshot: SnapshotMessage[];
}

/** The messages of a conversation the person chose to share with the feedback. */
export function ConversationViewer({ snapshot }: ConversationViewerProps) {
    const { t } = useTranslation();
    const prev = previousModels(snapshot);
    const messages = snapshot.map((msg, i) => <Message key={i} msg={msg} prevModel={prev[i]} />);
    return (
        <div>
            <div className={cx('mb-2 flex items-center gap-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                <MessageSquare className="size-4" strokeWidth={1.75} aria-hidden="true" />{t('org.feedback_conversation', 'Conversation')} ({snapshot.length})
            </div>
            <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto">{messages}</div>
        </div>
    );
}
