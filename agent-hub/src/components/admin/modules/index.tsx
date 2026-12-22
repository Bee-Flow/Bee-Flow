import { Boxes, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import StudioCodeVendorsEditor from './StudioCodeVendorsEditor';
import MarketplaceTab from './MarketplaceTab';
import ModuleCard from './ModuleCard';
import RemoveModuleDialog from './RemoveModuleDialog';
import { useAdminModules, useImportModule, useRemoveModule } from '@/api/queries/modules';
import { type AdminModule } from '@/api/queries/modules.types';
import { useTranslation } from '@/hooks/useTranslation';
import { useEntitlements } from '../../licensing/EntitlementsContext';
import Spinner from '@/components/shared/Spinner';
import { ALERT_ERROR, ALERT_INFO, ALERT_SUCCESS, CHIP_SUCCESS } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';

type ModulesTab = 'installed' | 'marketplace' | 'app-libraries';

// Preserve the Marketplace checkout return link and expose a server-wide package review link.
function initialTab(): ModulesTab {
    const tab = new URLSearchParams(window.location.search).get('tab');
    return tab === 'marketplace' || tab === 'app-libraries' ? tab : 'installed';
}
const TAB_PREFIX = 'modules';

/** The look of a flash message, by its type. */
const FLASH_CLASS: Record<string, string> = { success: ALERT_SUCCESS, info: ALERT_INFO, error: ALERT_ERROR };

export default function ModulesPanel() {
    const { t } = useTranslation();
    const { data: modules = [], isLoading, isError, refetch } = useAdminModules();
    const importModule = useImportModule();
    const removeModule = useRemoveModule();
    const { reload: reloadEntitlements } = useEntitlements();

    const [tab, setTab] = useState<ModulesTab>(initialTab);
    const libraries = tab === 'app-libraries';
    const [message, setMessage] = useState<{ type: string; text: string } | null>(null);
    const [removeTarget, setRemoveTarget] = useState<AdminModule | null>(null);

    const flashTimer = useRef<NodeJS.Timeout>(null);
    useEffect(() => () => clearTimeout(flashTimer.current as NodeJS.Timeout), []);
    const flash = (msg: { type: string; text: string }) => {
        setMessage(msg);
        clearTimeout(flashTimer.current as NodeJS.Timeout);
        flashTimer.current = setTimeout(() => setMessage(null), 3000);
    };

    // The API layer surfaces wire error slugs as the Error message — translate
    // the known ones instead of flashing the raw slug.
    const errorText = (e: Error, fallback: string) => {
        if (e?.message === 'module_unavailable') return t('modules.error_unavailable');
        if (e?.message === 'not_found') return t('modules.error_not_found');
        return e?.message || fallback;
    };

    const handleImport = (module: AdminModule) => {
        importModule.mutate(module.id, {
            onSuccess: () => {
                // Refresh the acting super-admin's own entitlements so the
                // module's surfaces (e.g. its Studio tab) appear without a
                // page reload. Other members pick it up on their next reload.
                reloadEntitlements();
                flash({ type: 'success', text: t('modules.import_success', { name: module.name }) });
            },
            onError: (e) => flash({ type: 'error', text: errorText(e, 'Import failed') }),
        });
    };

    const handleRemoveConfirm = () => {
        const module = removeTarget;
        if (!module) return;
        removeModule.mutate(module.id, {
            onSuccess: () => {
                setRemoveTarget(null);
                reloadEntitlements();
                flash({ type: 'success', text: t('modules.remove_success', { name: module.name }) });
            },
            onError: (e) => {
                setRemoveTarget(null);
                flash({ type: 'error', text: errorText(e, 'Remove failed') });
            },
        });
    };

    const importedCount = modules.filter(m => m.status === 'imported').length;

    const TABS = [
        { id: 'installed' as const, label: t('modules.tab_installed') },
        { id: 'marketplace' as const, label: t('modules.tab_marketplace') },
        { id: 'app-libraries' as const, label: t('studio_packages.tab', 'App libraries') },
    ];

    return (
        <div className="flex flex-col gap-4">
            {removeTarget && (
                <RemoveModuleDialog
                    module={removeTarget}
                    busy={removeModule.isPending}
                    onCancel={() => setRemoveTarget(null)}
                    onConfirm={handleRemoveConfirm}
                />
            )}

            {/* The page header (the rail label) is the dashboard frame's; the intro stays with the panel. */}
            {!libraries && <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('modules.subtitle')} {t('modules.members_reload_hint')}
            </p>}

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Tabs wrap value={tab} onChange={setTab} items={TABS} label={t('modules.title')} idPrefix={TAB_PREFIX} />
                {!libraries && importedCount > 0 ? <span className={CHIP_SUCCESS}>{t('modules.imported_count', { count: importedCount })}</span> : null}
            </div>

            {/* Success / info / error flash */}
            {!libraries && message && (
                <div className={FLASH_CLASS[message.type] ?? ALERT_ERROR} role="status">
                    {message.text}
                </div>
            )}

            <div role="tabpanel" id={tabPanelId(TAB_PREFIX, tab)} aria-labelledby={tabId(TAB_PREFIX, tab)}>
            {libraries ? (
                <StudioCodeVendorsEditor />
            ) : tab === 'marketplace' ? (
                <MarketplaceTab flash={flash} reloadEntitlements={reloadEntitlements} />
            ) : isLoading ? (
                <div className="flex items-center justify-center py-20" data-testid="modules-loading">
                    <Spinner />
                </div>
            ) : isError ? (
                <div className={`${ALERT_ERROR} items-center justify-between`} data-testid="modules-error">
                    <span>{t('modules.error_load')}</span>
                    <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => refetch()}>{t('modules.retry')}</Button>
                </div>
            ) : modules.length === 0 ? (
                <div data-testid="modules-empty">
                    <EmptyState icon={Boxes} message={t('modules.empty')} />
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {modules.map(module => (
                        <ModuleCard
                            key={module.id}
                            module={module}
                            onImport={handleImport}
                            onRemoveRequest={setRemoveTarget}
                            busy={
                                (importModule.isPending && importModule.variables === module.id) ||
                                (removeModule.isPending && removeModule.variables === module.id)
                            }
                        />
                    ))}
                </div>
            )}
            </div>
        </div>
    );
}
