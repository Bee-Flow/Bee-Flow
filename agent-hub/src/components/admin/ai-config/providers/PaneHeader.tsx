import type { ReactNode } from 'react';
import { CHIP, CHIP_SUCCESS } from '@/components/shared/adminUi';
import { PROVIDER_ICON_CLASS } from './providerRegistry';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';

interface PaneHeaderProps {
    icon: string;
    /** The avatar chip's surface; the neutral provider chip when left out. */
    iconClass?: string;
    title: string;
    connected: boolean;
    /** Replaces the "Connected" chip text (a runtime reads "Self-hosted"). */
    statusLabel?: string;
    description?: string;
    docsUrl?: string;
    docsLabel?: string;
    children?: ReactNode;
}

/** Icon, name, status chip, one-line description and docs link of a provider pane. */
export default function PaneHeader({ icon, iconClass = PROVIDER_ICON_CLASS, title, connected, statusLabel, description, docsUrl, docsLabel, children }: PaneHeaderProps) {
    const { t } = useTranslation();
    return (
        <header className="flex items-start gap-3">
            <div aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] text-xl ${iconClass}`}>
                {icon}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 className="m-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">{title}</h2>
                    <span className={connected ? CHIP_SUCCESS : CHIP}>
                        {statusLabel ?? (connected ? t('admin_ai_config.status_connected', 'Connected') : t('admin_ai_config.status_not_connected', 'Not connected'))}
                    </span>
                </div>
                {description ? <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{description}</p> : null}
                {docsUrl ? (
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                        {t('admin_ai_config.apikey_get_from')}{' '}
                        <a href={docsUrl} target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--ui-text)]">{docsLabel || docsUrl}</a>
                    </p>
                ) : null}
            </div>
            {children}
        </header>
    );
}
