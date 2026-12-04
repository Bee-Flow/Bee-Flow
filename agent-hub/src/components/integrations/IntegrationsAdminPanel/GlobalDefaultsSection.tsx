// "Defaults for new organisations" section of Platform services: the
// integrations an organisation is created with (a copy) or follows live when it
// has no list of its own, one settings list per category with a switch per
// integration that saves at once. Who may use an integration is chosen under
// Access; an integration the server cannot serve yet (no OAuth app, key or
// binding) carries a "Not set up on this server" chip. The dashboard's page
// frame draws the header (the rail label), so the section opens with what the
// defaults do.
import { ArrowRight } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useShellProps } from '@/authedApp/useShellProps';
import { useAdminOrgChoice } from '@/components/admin/dashboard/useAdminOrg';
import { useOrgIntegrationAvailability } from '@/api/queries/orgIntegrationAvailability';
import { availabilityReasonText } from '@/utils/integrationAvailability';
import { SettingRow, SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { Switch } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import type { GlobalDefaultsSectionProps } from './adminPanel.types';

/** Where an organisation's integrations are chosen: Access > Ceiling. */
const ACCESS_PATH = 'admin/access/ceiling';

/**
 * The catalogue integrations this server cannot serve. Whether an integration
 * is set up is a fact of the server, the same for every organisation, so the
 * availability of the dashboard's organisation (or the viewer's own) answers
 * it; without either, or while it loads, nothing is marked.
 */
function useNotSetUpOnServer(): (id: string) => boolean {
    const choice = useAdminOrgChoice();
    const orgId = choice?.orgId ?? choice?.homeOrganization?.id ?? null;
    const integrations = useOrgIntegrationAvailability(orgId).data?.integrations;
    return (id: string) => integrations?.[id]?.serverConfigured === false;
}

export default function GlobalDefaultsSection({
    enableAllDefaults, disableAllDefaults, categories, allIntegrations,
    isDefaultEnabled, toggleDefault,
}: GlobalDefaultsSectionProps) {
    const { t } = useTranslation();
    const { onNavigate } = useShellProps({});
    const notSetUp = useNotSetUpOnServer();
    const notSetUpText = availabilityReasonText(t, 'not_configured');
    return (
        <div className="flex flex-col gap-6" data-testid="platform-defaults">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <p className={cx('m-0 max-w-2xl text-[var(--ui-text-muted)]', TEXT_MD)}>
                    {t('admin_platform.defaults_intro', 'Organisations created on this server start with a copy of these. An organisation without a list of its own follows them live, existing ones included.')}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={enableAllDefaults}>{t('admin_platform.defaults_enable_all', 'Turn all on')}</Button>
                    <Button variant="secondary" size="sm" onClick={disableAllDefaults}>{t('admin_platform.defaults_disable_all', 'Turn all off')}</Button>
                </div>
            </div>

            {categories.map(cat => (
                <SettingsGroup key={cat} title={cat}>
                    <SettingsList>
                        {allIntegrations.filter(i => i.category === cat).map(integ => (
                            <SettingRow
                                inline
                                key={integ.id}
                                icon={integ.icon || undefined}
                                label={(
                                    <span className="flex flex-wrap items-center gap-2">
                                        {integ.label}
                                        {notSetUp(integ.id) ? <span className="inline-flex" data-testid={`not-set-up-${integ.id}`}><Tag label={notSetUpText} /></span> : null}
                                    </span>
                                )}
                                hint={integ.description}
                            >
                                <div className="flex justify-end">
                                    <Switch checked={isDefaultEnabled(integ.id)} onChange={() => toggleDefault(integ.id)} label={integ.label} />
                                </div>
                            </SettingRow>
                        ))}
                    </SettingsList>
                </SettingsGroup>
            ))}

            <Banner
                message={t('admin_platform.defaults_access_note', 'Who may use each integration (per organisation, per group or for all members) is chosen under Access. These defaults only decide what a new organisation starts with.')}
                action={onNavigate ? (
                    <Button variant="ghost" size="sm" onClick={() => onNavigate(ACCESS_PATH)}>
                        {t('admin_platform.open_access', 'Open Access')}
                        <ArrowRight className="size-4" aria-hidden="true" />
                    </Button>
                ) : undefined}
            />
        </div>
    );
}
