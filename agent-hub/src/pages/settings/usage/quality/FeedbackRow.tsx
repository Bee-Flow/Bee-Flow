import { Fragment } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { shortModel, fmtTime } from '../format';
import { getSourceDetails } from '../widgets';
import { Swatch } from '../shell';
import { ConversationViewer } from './ConversationViewer';
import { parseSnapshot } from './qualityModel';
import type { FeedbackItem } from './qualityData';

const PILL = cx('inline-flex items-center rounded-[var(--ui-radius-sm)] px-2 py-0.5 font-medium', TEXT_XS);
const CELL = 'border-t border-[var(--ui-border)] px-3 py-3 align-top text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text)]';

export interface FeedbackRowProps {
    item: FeedbackItem;
    open: boolean;
    onToggle: () => void;
}

export function FeedbackRow({ item, open, onToggle }: FeedbackRowProps) {
    const { t, resolvedLocale } = useTranslation();
    const snapshot = parseSnapshot(item.conversation_snapshot);
    const isUp = item.rating === 'up';
    const where = getSourceDetails(item.source || '', t);
    return (
        <Fragment>
            <tr>
                <td className={CELL}>
                    <span className={`${PILL} ${isUp
                        ? 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]'
                        : 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]'}`}
                    >
                        {isUp ? t('org.feedback_positive', 'Positive') : t('org.feedback_negative', 'Negative')}
                    </span>
                </td>
                <td className={CELL}>
                    {item.comment
                        ? <p className="m-0 max-w-[60ch] whitespace-normal text-[var(--ui-text)]">&ldquo;{item.comment}&rdquo;</p>
                        : <p className="m-0 italic text-[var(--ui-text-muted)]">{t('org.feedback_no_comment', 'no comment')}</p>}
                </td>
                <td className={`${CELL} whitespace-nowrap`}>
                    {item.source || item.agent_name ? (
                        <span className="inline-flex items-center gap-2">
                            <Swatch color={where.color} className="size-2.5 rounded-[3px]" />
                            {where.label}
                            {item.agent_name && <span className="text-[var(--ui-text-muted)]">· {item.agent_name}</span>}
                        </span>
                    ) : <span className="text-[var(--ui-text-muted)]">—</span>}
                </td>
                <td className={`${CELL} whitespace-nowrap`} title={item.model}>{item.model ? shortModel(item.model) : '—'}</td>
                <td className={`${CELL} whitespace-nowrap`}>{item.person?.name || t('org.feedback_anonymous', 'Anonymous')}</td>
                <td className={cx(CELL, 'whitespace-nowrap text-right !text-[var(--ui-text-muted)]')}>{fmtTime(item.created_at, resolvedLocale)}</td>
                <td className={`${CELL} whitespace-nowrap text-right`}>
                    {snapshot ? (
                        <button
                            type="button"
                            aria-expanded={open}
                            onClick={onToggle}
                            className={cx('cursor-pointer rounded-[var(--ui-radius-sm)] border-0 bg-transparent p-0 font-medium text-[var(--ui-text)] underline decoration-[var(--ui-border-strong)] underline-offset-2 hover:decoration-[var(--ui-text)]', TEXT_SM, FOCUS_RING)}
                        >
                            {open ? t('org.feedback_hide_conversation', 'Hide conversation') : t('org.feedback_open_conversation', 'Open conversation')} <span aria-hidden="true">→</span>
                        </button>
                    ) : <span className={cx('italic text-[var(--ui-text-muted)]', TEXT_SM)}>{t('org.feedback_not_shared', 'not shared')}</span>}
                </td>
            </tr>
            {open && snapshot && (
                <tr>
                    <td colSpan={7} className="bg-[var(--ui-bg-subtle)] px-4 py-3">
                        <ConversationViewer snapshot={snapshot} />
                    </td>
                </tr>
            )}
        </Fragment>
    );
}
