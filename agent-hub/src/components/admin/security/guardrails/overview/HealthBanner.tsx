import { AlertTriangle, ShieldOff } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface HealthBannerProps {
    status?: { configured?: boolean; reachable?: boolean } | null;
    onInstall?: () => void;
}

/**
 * "Every PII control on this page is decoration right now."
 *
 * `GET /api/org-privacy-shield/user/guard-status` reports `{configured, reachable}`.
 * Without the guard sidecar, `detectPii()` returns null and the chat path fails
 * OPEN — the shield can be switched on, categories can be picked, a threshold
 * can be tuned, and none of it detects anything. That state is currently
 * invisible everywhere except the server log, which is exactly the "works on
 * dev, not for the customer" class of ticket.
 *
 * Renders nothing when healthy: a banner that is always present stops being read.
 */
const HealthBanner = ({ status, onInstall }: HealthBannerProps) => {
    const { t } = useTranslation();
    if (!status) return null;                       // still probing
    if (status.configured && status.reachable) return null;

    const notConfigured = !status.configured;
    const Icon = notConfigured ? ShieldOff : AlertTriangle;

    return (
        // The kit Banner's warning tone (soft background, no border), with a title line the one-sentence Banner has no room for.
        <div role="status" className="flex items-start gap-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-warning-soft)] px-4 py-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-[var(--ui-warning)]" strokeWidth={1.75} aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    {notConfigured
                        ? t('admin.gr_health_absent_title', 'PII Guard is not installed')
                        : t('admin.gr_health_unreachable_title', 'PII Guard is unreachable')}
                </p>
                <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {notConfigured
                        ? t('admin.gr_health_absent_desc', 'Personal-data detection cannot run, so the PII settings below have no effect. Regex patterns and sensitive terms still work — they do not need the service.')
                        : t('admin.gr_health_unreachable_desc', 'The service is configured but not answering. Organisations set to fail closed are blocking messages; organisations set to fail open are sending them unmasked.')}
                </p>
            </div>
            {onInstall && notConfigured && (
                <Button variant="secondary" size="sm" onClick={onInstall}>
                    {t('admin.gr_health_install', 'Install')}
                </Button>
            )}
        </div>
    );
};

export default HealthBanner;
