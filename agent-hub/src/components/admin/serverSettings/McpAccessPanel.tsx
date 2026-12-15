import { useState } from 'react';
import { ArrowRight, ChevronDown, RefreshCw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { ChoiceList } from './Basics';
import type { LoadedProps } from './index';
import { ReviewBar } from './ReviewBar';
import { useBasicSettings } from './useBasicSettings';

const link = cx('inline-flex items-center gap-1 rounded font-medium text-[var(--ui-accent-ink)] hover:underline', FOCUS_RING, TEXT_SM);

export function McpAccessPanel({ data, refresh, refreshing, failed }: LoadedProps) {
    const { t } = useTranslation();
    const [saved, setSaved] = useState(false);
    const basic = useBasicSettings(data, refresh, () => setSaved(true));
    const state = {
        ...basic,
        choose: (...args: Parameters<typeof basic.choose>) => { setSaved(false); basic.choose(...args); },
    };
    const controls = state.choices.filter(c => c.rows[0].group === 'mcpAccess');
    const main = controls.filter(c => c.id !== 'mcpCms');
    const advanced = controls.filter(c => c.id === 'mcpCms');
    return (
        <div className="flex min-w-0 flex-col gap-4 text-[var(--ui-text)]">
            <div className="flex items-start justify-between gap-3">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('server_settings.mcp.scope')}</p>
                <IconButton label={t('server_settings.refresh')} icon={RefreshCw} disabled={refreshing || state.busy}
                    onClick={() => { setSaved(false); void refresh(); }} />
            </div>
            {failed && !state.conflict && <Banner tone="danger" message={t('server_settings.refresh_error')} />}
            {saved && <Banner tone="success" message={t('server_settings.basic.saved')} onDismiss={() => setSaved(false)} />}
            {!controls.length && <Banner tone="warning" message={t('server_settings.mcp.upgrade')} />}
            {main.length > 0 && <ChoiceList controls={main} state={state} />}
            <details className="group">
                <summary className={cx('flex w-fit cursor-pointer list-none items-center gap-1 rounded font-medium', FOCUS_RING, TEXT_MD)}>
                    {t('server_settings.advanced')}
                    <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
                </summary>
                <div className="mt-3 space-y-3">
                    {advanced.length > 0 && <ChoiceList controls={advanced} state={state} />}
                    <a className={link} href="/app/admin/organisation/mcp-access">
                        {t('server_settings.mcp.policy')} <ArrowRight className="size-4" aria-hidden="true" />
                    </a>
                </div>
            </details>
            <div className="space-y-1 border-t border-[var(--ui-border)] pt-4">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('server_settings.mcp.write')}</p>
                <a className={link} href="/app/settings/security#mcp-tokens">
                    {t('server_settings.mcp.tokens')} <ArrowRight className="size-4" aria-hidden="true" />
                </a>
            </div>
            {state.changes.length > 0 && <ReviewBar state={state} />}
        </div>
    );
}
