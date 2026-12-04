import { Plug } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';

interface ConnectHubBannerProps {
    licensed?: boolean;
    busy?: boolean;
    onConnect: () => void;
}

// Shown on the Marketplace tab when the install is not connected to the hub.
// The primary CTA opens the connect confirm dialog.
export default function ConnectHubBanner({ licensed = true, busy, onConnect }: ConnectHubBannerProps) {
    const { t } = useTranslation();
    return (
        <div
            className="flex flex-col gap-4 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4 sm:flex-row sm:items-center"
            data-testid="connect-hub-banner"
        >
            <div className="grid size-10 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                <Plug className="size-5" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
                <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('modules.connect_title')}</h2>
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {licensed ? t('modules.connect_body') : t('modules.connect_body_unlicensed')}
                </p>
            </div>
            <Button variant="primary" icon={Plug} busy={busy} onClick={onConnect}>
                {t('modules.connect_cta')}
            </Button>
        </div>
    );
}
