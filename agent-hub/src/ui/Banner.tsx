import type React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from './IconButton';
import { cx, TEXT_MD } from './cx';

/**
 * Banner: a full-width strip under the page header for a condition of the
 * whole page (not connected, read-only, offline). One at a time, with at most
 * one action. An error is announced at once (role alert), the rest politely.
 */
type BannerTone = 'info' | 'success' | 'warning' | 'danger';

const TONE: Record<BannerTone, { box: string; icon: string; Icon: typeof Info }> = {
    info: { box: 'bg-[var(--ui-info-soft)]', icon: 'text-[var(--ui-info)]', Icon: Info },
    success: { box: 'bg-[var(--ui-success-soft)]', icon: 'text-[var(--ui-success)]', Icon: CheckCircle2 },
    warning: { box: 'bg-[var(--ui-warning-soft)]', icon: 'text-[var(--ui-warning)]', Icon: AlertTriangle },
    danger: { box: 'bg-[var(--ui-danger-soft)]', icon: 'text-[var(--ui-danger)]', Icon: XCircle },
};

interface BannerProps {
    tone?: BannerTone;
    message: string;
    /** One action: a Button ("Connect your calendar"). */
    action?: React.ReactNode;
    onDismiss?: () => void;
}

export function Banner({ tone = 'info', message, action, onDismiss }: BannerProps) {
    const { t } = useTranslation();
    const { box, icon, Icon } = TONE[tone];
    return (
        <div
            role={tone === 'danger' ? 'alert' : 'status'}
            className={cx('flex w-full flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--ui-border)] px-4 py-2 text-[var(--ui-text)] sm:flex-nowrap', box, TEXT_MD)}
        >
            <Icon aria-hidden="true" className={cx('size-4 shrink-0', icon)} />
            <p className="min-w-0 flex-1">{message}</p>
            {action && <div className="shrink-0">{action}</div>}
            {onDismiss && <IconButton icon={X} size="sm" label={t('ui_kit.dismiss', 'Dismiss')} onClick={onDismiss} />}
        </div>
    );
}
