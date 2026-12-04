import { Bot, ChevronRight, Cpu, ExternalLink, MessageSquare, ThumbsDown, ThumbsUp } from 'lucide-react';
import { CHIP, CHIP_INFO, CHIP_WARNING } from '@/components/mcpLibrary/ui';
import { ConversationReplay, NoConversation } from './ConversationReplay';
import { parseSnapshot } from './feedbackModel';
import type { FeedbackItem, SnapshotMessage } from './feedbackModel';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { RelativeTime, shortModel } from '../shared';

/** Source, agent, model, tier and "n msgs" next to the user's name. */
function FeedbackChips({ item, snapshot }: { item: FeedbackItem; snapshot: SnapshotMessage[] | null }) {
    const { t } = useTranslation();
    const agentId = item.agent_id || '';
    return (
        <>
            {item.source && <span className={CHIP}>{item.source}</span>}
            {(item.agent_name || item.agent_id) && (
                <span className={CHIP_INFO} title={agentId}>
                    <Bot className="size-3" aria-hidden="true" />
                    {item.agent_name || (agentId.length > 20 ? agentId.slice(0, 20) + '…' : agentId)}
                </span>
            )}
            {item.model && (
                <span className={CHIP} title={item.model}>
                    <Cpu className="size-3" aria-hidden="true" />
                    {shortModel(item.model)}
                </span>
            )}
            {item.model_tier && (
                <span className={CHIP_WARNING} title={item.model_tier === 'auto' && item.model ? `auto → ${item.model}` : `tier: ${item.model_tier}`}>
                    tier: {item.model_tier}{item.model_tier === 'auto' && item.model ? ` → ${shortModel(item.model)}` : ''}
                </span>
            )}
            {!!snapshot && snapshot.length > 0 && (
                <span className={CHIP_INFO}>
                    <MessageSquare className="size-3" aria-hidden="true" />
                    {t('admin_monitoring.feedback_msgs', '{n} msgs', { n: snapshot.length })}
                </span>
            )}
        </>
    );
}

/** Expanded: ids, the comment in full, and the conversation replay. */
function FeedbackDetail({ item, snapshot }: { item: FeedbackItem; snapshot: SnapshotMessage[] | null }) {
    const { t } = useTranslation();
    const isUp = item.rating === 'up';
    return (
        <div className="bg-[var(--ui-bg-subtle)] py-4 pl-12 pr-4">
            <div className={cx('mb-3 flex flex-wrap gap-3 font-mono text-[var(--ui-text-muted)]', TEXT_XS)}>
                {item.conversation_id && (
                    <span className="inline-flex items-center gap-1">
                        <ExternalLink className="size-3" aria-hidden="true" />
                        Conv: {item.conversation_id.slice(0, 16)}…
                    </span>
                )}
                {item.message_id && <span>Msg: {item.message_id.slice(0, 16)}…</span>}
                {item.organization_id && <span>Org: {item.organization_id.slice(0, 16)}…</span>}
            </div>

            {item.comment && (
                <div className={cx('mb-3 rounded-[var(--ui-radius-md)] px-3.5 py-2.5', isUp ? 'bg-[var(--ui-success-soft)]' : 'bg-[var(--ui-danger-soft)]')}>
                    <div className={cx('mb-1 font-medium', TEXT_XS, isUp ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]')}>
                        {t('admin_monitoring.feedback_user_feedback', 'User feedback')}
                    </div>
                    <div className={cx('whitespace-pre-wrap text-[var(--ui-text)]', TEXT_MD)}>{item.comment}</div>
                </div>
            )}

            {snapshot && snapshot.length > 0 ? <ConversationReplay snapshot={snapshot} /> : <NoConversation />}
        </div>
    );
}

interface FeedbackRowProps {
    item: FeedbackItem;
    expanded: boolean;
    onToggle: () => void;
}

/** One feedback entry: the summary line, and its detail when expanded. */
export default function FeedbackRow({ item, expanded, onToggle }: FeedbackRowProps) {
    const snapshot = parseSnapshot(item.conversation_snapshot);
    const isUp = item.rating === 'up';
    const Rating = isUp ? ThumbsUp : ThumbsDown;
    return (
        <div className="border-b border-[var(--ui-border)] last:border-b-0">
            <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                onClick={onToggle}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
                className={cx('flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
            >
                <span className={cx('grid size-7 shrink-0 place-items-center rounded-full', isUp
                    ? 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
                    : 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]')}
                >
                    <Rating className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>

                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cx('mr-0.5 font-medium text-[var(--ui-text)]', TEXT_MD)}>{item.person?.name || item.user_id || 'Anonymous'}</span>
                        <FeedbackChips item={item} snapshot={snapshot} />
                    </div>
                    {item.comment && (
                        <div className={cx('mt-1 overflow-hidden text-ellipsis text-[var(--ui-text-muted)]', TEXT_SM, expanded ? 'whitespace-pre-wrap' : 'max-w-[500px] whitespace-nowrap')}>
                            "{item.comment}"
                        </div>
                    )}
                </div>

                <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_XS)}><RelativeTime value={item.created_at} /></span>
                <ChevronRight className={cx('size-4 shrink-0 text-[var(--ui-text-subtle)] transition-transform', expanded && 'rotate-90')} strokeWidth={1.75} aria-hidden="true" />
            </div>

            {expanded && <FeedbackDetail item={item} snapshot={snapshot} />}
        </div>
    );
}
