import { AlertTriangle, Bot, User } from 'lucide-react';
import { CHIP_WARNING } from '../mcpLibrary/ui';
import { useTranslation } from '../../hooks/useTranslation';
import { TEXT_XS, cx } from '@/ui/cx';
import EmailHtmlBody from './EmailHtmlBody';
import { formatRelative } from './supportInboxLabels';
import type { SupportMessage } from './SupportInboxPanel.types';

/** Reading text, as in the chat: 16 on the large leading. */
const READING = 'text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]';

/** Who wrote a message, as a tint (a card has a tint or a border, not both). */
function messageTint(m: SupportMessage): string {
    if (m.internal_note) return 'bg-[var(--ui-warning-soft)]';
    if (m.author_kind === 'staff') return 'bg-[var(--ui-success-soft)]';
    if (m.author_kind === 'ai') return 'bg-[var(--ui-info-soft)]';
    return 'bg-[var(--ui-bg-subtle)]';
}

/** The conversation of the open thread, one tinted card per message. */
export default function SupportMessageList({ messages }: { messages: SupportMessage[] }) {
    const { t } = useTranslation();
    return (
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {messages.map(m => {
                const isStaff = m.author_kind === 'staff';
                const isAI = m.author_kind === 'ai';
                const isSystem = m.author_kind === 'system';
                const Icon = isAI ? Bot : isSystem ? AlertTriangle : User;
                return (
                    <div key={m.id} className={cx('rounded-[var(--ui-radius-lg)] px-4 py-3 text-[var(--ui-text)]', messageTint(m))}>
                        <div className={cx('mb-1.5 flex items-center gap-2 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                            <Icon aria-hidden="true" className="size-4" strokeWidth={1.75} />
                            <span className={cx('font-medium', isStaff || isAI ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')}>
                                {m.author_display || m.author_kind}
                            </span>
                            {m.internal_note && <span className={CHIP_WARNING}>{t('support.support_inbox_internal_note', 'internal note')}</span>}
                            <span className="ml-auto">{formatRelative(m.created_at)}</span>
                        </div>
                        {m.body_html ? (
                            <div className="overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-white">
                                <EmailHtmlBody html={m.body_html} />
                            </div>
                        ) : (
                            <div className={cx('whitespace-pre-wrap', READING)}>{m.body}</div>
                        )}
                        {Array.isArray(m.kb_citations) && m.kb_citations.length > 0 && (
                            <div className={cx('mt-2 border-t border-[var(--ui-border)] pt-2 text-[var(--ui-text-muted)]', TEXT_XS)}>
                                Cited: {m.kb_citations.map(c => c.title).filter(Boolean).join(' · ')}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
