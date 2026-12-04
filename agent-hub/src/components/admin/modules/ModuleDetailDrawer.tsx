import { AlertTriangle, ArrowUpCircle, Download, Loader2, RefreshCw, ScrollText, ShoppingCart, X } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { ModuleIcon, priceLabel } from './MarketplaceModuleCard';
import MediaGallery from './MediaGallery';
import PermissionList from './PermissionList';
import UpdatePolicySelector from './UpdatePolicySelector';
import type { PolicyChange } from './UpdatePolicySelector';
import VersionHistory from './VersionHistory';
import { useMarketplaceModuleDetail, useModuleVersions } from '@/api/queries/modules';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { ALERT_ERROR, ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import type { MarketplaceModuleDetail, ModuleHealthRow } from '@/api/queries/modules.types';

/** What the drawer calls on the shared useModuleActions hook (moduleActions.js). */
interface ModuleDetailActions {
    awaitingIds: Set<string>;
    busyFor: (module: MarketplaceModuleDetail) => boolean;
    reactivateModule: (module: MarketplaceModuleDetail) => void;
    buy: (module: MarketplaceModuleDetail) => void;
    updateModule: (module: MarketplaceModuleDetail) => void;
    installModule: (module: MarketplaceModuleDetail) => void;
    paidRefresh: (module: MarketplaceModuleDetail) => void;
    setPolicy: (module: MarketplaceModuleDetail, policy: PolicyChange) => void;
    updatePolicy: { isPending: boolean };
    rollbackTo: (module: MarketplaceModuleDetail, version: string) => void;
    activateStagedVersion: (module: MarketplaceModuleDetail, version?: string) => void;
}

interface ModuleDetailDrawerProps {
    module: MarketplaceModuleDetail;
    health?: ModuleHealthRow | null;
    actions: ModuleDetailActions;
    onClose: () => void;
    onOpenLogs?: (module: MarketplaceModuleDetail) => void;
}

// Right-hand detail drawer for one marketplace module. Opened by card click or
// a ?module=<id> deep link (MarketplaceTab owns that URL state). Rich fields
// come from GET /marketplace/:id — a v1 hub omits most of them, so every tab
// renders defensively from the row we already have.

// Lazy: the markdown pipeline (katex / highlight.js / mermaid) is heavy and
// only needed when a hub readme is actually rendered.
const MarkdownRenderer = lazy(() => import('../../renderers/MarkdownRenderer'));

const TAB_IDS = ['overview', 'versions', 'permissions'];

// Tab id → label key (variable lookup; every value is in the dict).
const TAB_KEY: Record<string, string> = {
    overview: 'modules.details_overview',
    versions: 'modules.details_versions',
    permissions: 'modules.details_permissions',
};

export default function ModuleDetailDrawer({ module, health = null, actions, onClose, onOpenLogs }: ModuleDetailDrawerProps) {
    const { t } = useTranslation();
    const [tab, setTab] = useState('overview');

    const detailQuery = useMarketplaceModuleDetail(module.id);
    const detail = detailQuery.data || null;
    // Ledger truth fallback for when the detail endpoint doesn't join it yet.
    const versionsQuery = useModuleVersions(module.id, { enabled: !detail?.ledgerVersions });
    const ledgerVersions = detail?.ledgerVersions ?? versionsQuery.data ?? [];

    const quarantined = health?.ledgerStatus === 'quarantined';
    const sideloaded = health?.source === 'sideload';
    const pendingRestart = !!(module.pendingRestart || health?.pendingRestart);
    const awaiting = actions.awaitingIds.has(module.id);
    const busy = actions.busyFor(module);
    const installCount = detail?.install_count ?? module.installCount ?? null;
    const vendor = detail?.vendor ?? module.vendor;
    const readme = detail?.readme || null;

    // One primary action, mirroring the card footer's priority order.
    const primary = (() => {
        if (quarantined) return { label: t('modules.reactivate'), Icon: RefreshCw, run: () => actions.reactivateModule(module) };
        if (module.status === 'expired') return { label: t('modules.renew'), Icon: RefreshCw, run: () => actions.buy(module) };
        if (module.installed && module.updateAvailable && !sideloaded) {
            return { label: t('modules.update'), Icon: ArrowUpCircle, run: () => actions.updateModule(module) };
        }
        if (module.installed) return null;
        if (module.entitled) return { label: t('modules.install'), Icon: Download, run: () => actions.installModule(module) };
        if (awaiting) return { label: t('modules.paid_refresh'), Icon: RefreshCw, run: () => actions.paidRefresh(module) };
        if (!sideloaded) return { label: t('modules.buy'), Icon: ShoppingCart, run: () => actions.buy(module) };
        return null;
    })();

    return (
        // Bare, because the drawer brings its own surface; through Modal for
        // the focus trap, the ESC key and the return of focus to the card that
        // opened it.
        <Modal
            open
            onClose={onClose}
            placement="right"
            size="lg"
            variant="bare"
            data-testid="module-detail-drawer"
            label={module.name || module.id}
        >
            <div className="flex h-full flex-col overflow-y-auto border-l border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text)]">
                {/* Header */}
                <div className="flex flex-col gap-3 border-b border-[var(--ui-border)] px-5 py-4">
                    <div className="flex items-start gap-3">
                        <ModuleIcon icon={module.icon} />
                        <div className="min-w-0 flex-1">
                            <h2 className="m-0 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)]">{module.name}</h2>
                            <div className={cx('mt-1 flex flex-wrap items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {vendor && <span>{t('modules.details_by', { vendor })}</span>}
                                {module.latestVersion && <span>v{module.latestVersion}</span>}
                                {installCount != null && <span>{t('modules.install_count', { count: installCount })}</span>}
                                <Tag label={priceLabel(t, detail?.pricing ?? module.pricing)} />
                                {sideloaded && <Tag label={t('modules.badge_sideloaded')} />}
                            </div>
                        </div>
                        <div className="flex items-center gap-1">
                            {module.installed && onOpenLogs && (
                                <IconButton icon={ScrollText} size="sm" label={t('modules.details_logs')} onClick={() => onOpenLogs(module)} data-testid="drawer-logs" />
                            )}
                            <IconButton icon={X} size="sm" label={t('modules.close')} onClick={onClose} data-testid="drawer-close" />
                        </div>
                    </div>

                    {quarantined && (
                        <div className={`${ALERT_ERROR} items-center`}>
                            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                            {health?.lastActivationError || t('modules.badge_quarantined')}
                        </div>
                    )}
                    {pendingRestart && (
                        <div className={`${ALERT_WARNING} items-center`}>
                            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" /> {t('modules.badge_restart_required')}
                        </div>
                    )}

                    {primary && (
                        <Button variant="primary" icon={primary.Icon} busy={busy} onClick={primary.run} className="self-start" data-testid="drawer-primary-action">
                            {primary.label}
                        </Button>
                    )}
                </div>

                {/* Tabs: the kit's look (a fill on the chosen one); toggle buttons, so their test ids and pressed state stay */}
                <div className="flex gap-1 border-b border-[var(--ui-border)] px-5 py-2">
                    {TAB_IDS.map((id: string) => (
                        <button
                            key={id}
                            type="button"
                            onClick={() => setTab(id)}
                            aria-pressed={tab === id}
                            className={cx(
                                'inline-flex h-8 items-center rounded-[var(--ui-radius-md)] px-2.5 transition-colors',
                                tab === id ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                                TEXT_MD, FOCUS_RING,
                            )}
                            data-testid={`drawer-tab-${id}`}
                        >
                            {t(TAB_KEY[id])}
                        </button>
                    ))}
                </div>

                {/* Body */}
                <div className="flex-1 px-5 py-4">
                    {detailQuery.isLoading ? (
                        <div className="flex items-center justify-center py-16">
                            <Loader2 className="size-5 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
                        </div>
                    ) : tab === 'overview' ? (
                        <div className="space-y-4">
                            <MediaGallery moduleId={module.id} media={detail?.media} />
                            {readme ? (
                                <Suspense fallback={<Loader2 className="size-4 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />}>
                                    <MarkdownRenderer content={readme} className="text-sm" />
                                </Suspense>
                            ) : (
                                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                                    {module.description || t('modules.details_no_readme')}
                                </p>
                            )}
                        </div>
                    ) : tab === 'versions' ? (
                        <div className="space-y-4">
                            {module.installed && !sideloaded && (
                                <UpdatePolicySelector
                                    policy={detail?.updatePolicy}
                                    busy={actions.updatePolicy.isPending}
                                    onChange={(policy: PolicyChange) => actions.setPolicy(module, policy)}
                                />
                            )}
                            <VersionHistory
                                hubVersions={detail?.versions}
                                ledgerVersions={ledgerVersions}
                                busy={busy}
                                onRollback={(version: string) => actions.rollbackTo(module, version)}
                                onActivateStaged={(version: string) => actions.activateStagedVersion(module, version)}
                            />
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <PermissionList
                                permissions={detail?.permissions}
                                granted={detail?.grantedPermissions}
                            />
                            {detail?.grantedPermissions?.acceptedAt && (
                                <p className={cx('m-0 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                                    {t('modules.permissions.accepted_at', {
                                        by: detail.grantedPermissions.acceptedBy || '—',
                                        at: new Date(detail.grantedPermissions.acceptedAt).toLocaleString(),
                                    })}
                                </p>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    );
}
