import { ExternalLink, PanelsTopLeft } from 'lucide-react';
import type { AppEvidence } from '@/shared/mcp/apps.mts';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { CHIP_INFO } from './ui';

/** A linked tool is stronger evidence than a standalone resource or a
 * statement about a possible deployment in the provider's documentation. */
export function AppBadge({ evidence, detected }: { evidence?: AppEvidence | null; detected?: 'tool' | 'resource' }) {
    const { t } = useTranslation();
    if (!evidence && !detected) return null;
    const label = detected === 'tool' ? t('mcp_setup.apps.connected', 'MCP Apps · detected')
        : detected === 'resource' || evidence?.kind === 'resources' ? t('mcp_setup.apps.resource', 'MCP Apps · views only')
            : evidence?.kind === 'linked' ? t('mcp_setup.apps.checked', 'MCP Apps · verified')
                : t('mcp_setup.apps.vendor', 'MCP Apps · provider');
    const content = <><PanelsTopLeft size={12} aria-hidden="true" />{label}</>;
    if (!evidence || detected) return <span className={CHIP_INFO}>{content}</span>;
    return (
        <a href={evidence.source} target="_blank" rel="noopener noreferrer"
            className={cx(CHIP_INFO, 'hover:underline', FOCUS_RING)}
            title={t('mcp_setup.apps.source', 'Open the provider’s documentation')}>
            {content}<ExternalLink size={10} aria-hidden="true" />
        </a>
    );
}

export function AppHelp({ richVisuals }: { richVisuals?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className={cx('flex flex-col gap-1 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <p className="m-0">{t('mcp_setup.apps.about', 'MCP Apps can show a map, chart or other interactive view in chat. Verified means we found a view linked to an action. Provider means it is documented. Views only means we found a screen without a linked action.')}</p>
            <p className="m-0">{t('mcp_setup.apps.check', 'Check the connection to see which actions offer a view for your account. A missing label means support is unknown. Extra actions from inside a view are blocked.')}</p>
            {richVisuals === false && <p className="m-0 font-medium text-[var(--ui-text)]">
                {t('mcp_setup.apps.disabled', 'Interactive views are off for this organisation. An administrator can enable rich visuals in the organisation’s chat settings.')}
                {' '}<a className={cx('underline underline-offset-2', FOCUS_RING)} href="/app/admin/organisation/conversations" target="_blank" rel="noopener noreferrer">
                    {t('mcp_setup.apps.settings', 'Open conversation settings')}
                </a>
            </p>}
        </div>
    );
}
