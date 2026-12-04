import { CheckCircle, Clock, Trash2 } from 'lucide-react';
import type { WaitlistUser } from './useSignupSettings';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';

interface WaitlistQueueProps {
    users: WaitlistUser[];
    onApprove: (u: WaitlistUser) => void;
    onReject: (u: WaitlistUser) => void;
}

/** Users waiting for account approval. */
export default function WaitlistQueue({ users, onApprove, onReject }: WaitlistQueueProps) {
    const { t } = useTranslation();
    return (
        <div>
            <div className="flex items-end justify-between gap-4 mb-3">
                <div>
                    <h3 className="flex items-center gap-2 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                        <Clock className="size-4 text-[var(--ui-warning)]" aria-hidden="true" />
                        {t('admin_subscriptions.access_waitlist_queue', 'Waitlist queue')}
                        {users.length > 0 && <Badge tone="warning" size="sm">{users.length}</Badge>}
                    </h3>
                    <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('admin_subscriptions.access_waitlist_queue_desc', 'Users waiting for account approval.')}</p>
                </div>
            </div>

            {users.length === 0 ? (
                <EmptyState
                    icon={CheckCircle}
                    title={t('admin_subscriptions.access_waitlist_empty', 'No users in the waitlist')}
                    message={t('admin_subscriptions.access_waitlist_empty_desc', 'When waitlist mode is on, new signups appear here for approval.')}
                />
            ) : (
                <Card padded={false}>
                    {users.map((u, idx) => (
                        <div
                            key={u.id}
                            className={`flex items-center justify-between gap-3 px-4 py-3 ${idx < users.length - 1 ? 'border-b border-[var(--ui-border)]' : ''}`}
                        >
                            <div className="min-w-0">
                                <div className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)] truncate">{u.displayName || u.username}</div>
                                <div className="flex flex-wrap gap-x-3 mt-0.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                                    {u.email && <span>{u.email}</span>}
                                    {u.createdAt && <span>{t('admin_subscriptions.access_signed_up', 'Signed up {date}', { date: new Date(u.createdAt).toLocaleDateString() })}</span>}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <Button size="sm" variant="secondary" icon={CheckCircle} onClick={() => onApprove(u)}>{t('admin_subscriptions.access_approve', 'Approve')}</Button>
                                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => onReject(u)}>{t('admin_subscriptions.access_reject', 'Reject')}</Button>
                            </div>
                        </div>
                    ))}
                </Card>
            )}
        </div>
    );
}
