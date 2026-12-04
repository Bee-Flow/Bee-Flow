import { Bot, MessageSquare, User } from 'lucide-react';
import type { SnapshotMessage } from './feedbackModel';
import { useTranslation } from '@/hooks/useTranslation';
import { RelativeTime } from '../shared';
import { MarkdownRenderer } from '../sharedTyped';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** One message of the shared conversation; empty system/tool messages render nothing. */
function SnapshotBubble({ msg }: { msg: SnapshotMessage }) {
    const isUserMsg = msg.role === 'user';
    const content = typeof msg.content === 'string'
        ? msg.content
        : JSON.stringify(msg.content);
    // Skip empty system/tool messages
    if (!content || content.trim().length === 0) return null;
    // Truncate very long messages
    const truncated = content.length > 800
        ? content.slice(0, 800) + '…'
        : content;

    return (
        <div className={`flex ${isUserMsg ? 'justify-end' : 'justify-start'}`}>
            <div className={cx('max-w-[85%] rounded-[var(--ui-radius-lg)] px-3 py-2', isUserMsg
                ? 'bg-[var(--ui-bg-hover)]'
                : 'border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]')}
            >
                <div className={cx('mb-1 flex items-center gap-1.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {isUserMsg ? <User className="size-3" aria-hidden="true" /> : <Bot className="size-3" aria-hidden="true" />}
                    <span>{isUserMsg ? 'User' : 'AI'}</span>
                    {msg.timestamp && <span className="ml-auto pl-2 font-normal"><RelativeTime value={msg.timestamp} /></span>}
                </div>
                <div className={cx('prose prose-sm max-w-none break-words text-[var(--ui-text)] dark:prose-invert', TEXT_MD)}>
                    {isUserMsg
                        ? <span className="whitespace-pre-wrap">{truncated}</span>
                        : <MarkdownRenderer content={truncated} />
                    }
                </div>
            </div>
        </div>
    );
}

/** The conversation the user shared with their feedback. */
export function ConversationReplay({ snapshot }: { snapshot: SnapshotMessage[] }) {
    const { t } = useTranslation();
    return (
        <div>
            <div className={cx('mb-2 flex items-center gap-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                <MessageSquare className="size-4" strokeWidth={1.75} aria-hidden="true" />
                {t('admin_monitoring.feedback_conversation', 'Conversation ({n} messages)', { n: snapshot.length })}
            </div>
            <div className="flex max-h-[400px] flex-col gap-2 overflow-y-auto p-0.5">
                {snapshot.map((msg, mi) => <SnapshotBubble key={mi} msg={msg} />)}
            </div>
        </div>
    );
}

/** No conversation was shared with this feedback. */
export function NoConversation() {
    const { t } = useTranslation();
    return (
        <div className="rounded-[var(--ui-radius-lg)] border border-dashed border-[var(--ui-border)] p-4 text-center">
            <MessageSquare className="mx-auto mb-2 size-5 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
            <div className={cx('text-[var(--ui-text)]', TEXT_MD)}>{t('admin_monitoring.feedback_no_convo', 'No conversation shared')}</div>
            <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_monitoring.feedback_no_convo_hint', 'User did not include conversation context with this feedback')}
            </div>
        </div>
    );
}
