import { Wrench, ExternalLink } from 'lucide-react';
import { HealthChip } from './ConnectorHealthPanel';
import { sevMeta } from './healthMeta';
import OrgEventTimeline from './OrgEventTimeline';
import { useTranslation } from '@/hooks/useTranslation';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { FleetOrg, HealthProblem } from './healthMeta';

interface OrgHealthDrawerProps {
    org: FleetOrg | null;
    onClose: () => void;
    onNavigate?: (path: string) => void;
}

/**
 * OrgHealthDrawer — right-side drill-in for one Nextcloud-connected org:
 * current open problems (from the fleet payload) + the audit/event timeline.
 * A kit Drawer: Escape or a press on the backdrop closes it, Tab stays
 * inside, focus returns to the org row. Problems render the
 * server-sanitized message verbatim plus a distinct "How to fix" remediation
 * block — never raw meta.
 */
export default function OrgHealthDrawer({ org, onClose, onNavigate }: OrgHealthDrawerProps) {
    const { t } = useTranslation();

    if (!org) return null;
    const problems = Array.isArray(org.problems) ? org.problems : [];

    const label = cx('m-0 mb-2 font-medium text-[var(--ui-text-muted)]', TEXT_SM);
    return (
        <Drawer open onClose={onClose} size="wide" title={org.name}>
            <div className="flex flex-col gap-6">
                <div className="flex flex-col gap-1">
                    <div><HealthChip health={org.health} /></div>
                    {org.ncBaseUrl && <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{org.ncBaseUrl}</div>}
                    <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                        {org.ncProvisionedAt && <>{t('admin.ch_provisioned', 'Connected')}: {new Date(org.ncProvisionedAt).toLocaleDateString()}</>}
                        {org.ncProvisionedAt && org.ncLastSyncAt && ' · '}
                        {org.ncLastSyncAt && <>{t('admin.ch_last_sync', 'Last sync')}: {new Date(org.ncLastSyncAt).toLocaleString()}</>}
                    </div>
                </div>

                {/* Current problems */}
                <section>
                    <h3 className={label}>{t('admin.ch_problems_title', 'Current problems')}</h3>
                    {problems.length === 0 ? (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                            {t('admin.ch_no_problems', 'No open problems.')}
                        </p>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {problems.map((p: HealthProblem, i: number) => {
                                const sm = sevMeta(p.severity);
                                return (
                                    <div key={`${p.code}-${i}`} className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] p-4">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: sm.dot }} />
                                            <span className={cx('rounded border px-1.5 py-0.5 font-mono', TEXT_XS, sm.chip)}>
                                                {p.code}
                                            </span>
                                            <span className={cx('ml-auto whitespace-nowrap text-[var(--ui-text-muted)]', TEXT_XS)}>
                                                {p.count > 1 && `${p.count}× · `}
                                                {p.lastSeenAt ? new Date(p.lastSeenAt).toLocaleString() : ''}
                                            </span>
                                        </div>
                                        <div className={cx('mt-2 text-[var(--ui-text)]', TEXT_MD)}>{p.message}</div>
                                        {p.remediation && (
                                            <div className="mt-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3">
                                                <div className={cx('mb-1 flex items-center gap-1.5 font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>
                                                    <Wrench className="size-3.5" aria-hidden="true" />
                                                    {t('admin.ch_remediation', 'How to fix')}
                                                </div>
                                                <div className={cx('text-[var(--ui-text)]', TEXT_SM)}>{p.remediation}</div>
                                            </div>
                                        )}
                                        {p.code === 'chat.subscription_blocked' && onNavigate && (
                                            <Button variant="secondary" size="sm" icon={ExternalLink} className="mt-3" onClick={() => onNavigate('admin/subscriptions')}>
                                                {t('admin.ch_open_subscriptions', 'Open subscriptions')}
                                            </Button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                {/* Event timeline */}
                <section>
                    <h3 className={label}>{t('admin.ch_timeline_title', 'Event timeline')}</h3>
                    <OrgEventTimeline orgId={org.id} />
                </section>
            </div>
        </Drawer>
    );
}
