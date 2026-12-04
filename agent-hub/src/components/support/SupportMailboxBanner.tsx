import { Mail, Unlink } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TEXT_MD, TEXT_SM, cx } from '@/ui/cx';
import { formatRelative } from './supportInboxLabels';
import type { SupportMailbox } from './SupportInboxPanel.types';

interface SupportMailboxBannerProps {
    mailbox: SupportMailbox;
    disconnecting: boolean;
    onDisconnect: () => void;
}

/** A mailbox feeds the inbox: a warning-soft notice with the way out (its confirmation holds the danger button). */
export default function SupportMailboxBanner({ mailbox, disconnecting, onDisconnect }: SupportMailboxBannerProps) {
    const { t } = useTranslation();
    return (
        <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[var(--ui-radius-lg)] bg-[var(--ui-warning-soft)] px-4 py-3">
            <div className="flex min-w-0 items-start gap-3">
                <Mail className="mt-0.5 size-4 shrink-0 text-[var(--ui-warning)]" aria-hidden="true" />
                <div className="min-w-0">
                    <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {t('support.support_inbox_an_email_box_is_feeding_this_inbox', 'An email box is feeding this inbox')}
                    </div>
                    <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {mailbox.count === 1 ? t('support.support_inbox_ticket_one', '{count} ticket here came in over a connected mailbox', { count: 1 }) : t('support.support_inbox_ticket_other', '{count} tickets here came in over a connected mailbox', { count: mailbox.count })}
                        {mailbox.activeCount ? ` ${t('support.mailbox_still_active', '({count} still active)', { count: mailbox.activeCount })}` : ''}
                        {mailbox.lastAt ? ` ${t('support.mailbox_last_message', '· last message {when}', { when: formatRelative(mailbox.lastAt) })}` : ''}{t('support.support_inbox_disconnecting_removes_them_marketing', '. Disconnecting removes them; marketing-form and in-app tickets stay.')}
                    </div>
                </div>
            </div>
            <Button variant="secondary" size="sm" icon={Unlink} onClick={onDisconnect} disabled={disconnecting}>
                {disconnecting ? t('support.inbox_mailbox_disconnecting', 'Disconnecting…') : t('support.inbox_mailbox_disconnect', 'Disconnect mailbox')}
            </Button>
        </div>
    );
}
