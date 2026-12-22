import { BookOpen, Building2 } from 'lucide-react';
import React, { useMemo } from 'react';

import useShieldEvidence from './activity/useShieldEvidence';
import { derivePosture } from './orgShieldPosture';
import { buildStripItems, dirtyChips } from './orgShieldStrip';
import { ALL_TAB_IDS, DEFAULT_TAB, TAB_IDS, normaliseTab } from './orgShieldTabs';
import type { TypeErrorEntry } from './ownData/OwnDataList';
import HowItWorksPanel from './parts/HowItWorksPanel';
import ShieldClampBanner from './parts/ShieldClampBanner';
import ShieldHeader from './parts/ShieldHeader';
import ShieldLoadError from './parts/ShieldLoadError';
import ShieldPane from './parts/ShieldPane';
import ShieldPipeline from './parts/ShieldPipeline';
import ShieldSaveBar from './parts/ShieldSaveBar';
import { toolGapCount } from './tabs/checks/checksModel';
import useOrgShield, { type ShieldSaveResult } from './useOrgShield';
import useShieldEnvironment, { type ShieldEnvironment } from './useShieldEnvironment';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import { useUrlQueryParam } from '@/hooks/useUrlTab';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { toast } from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { Select } from '@/ui/fields';
import { ShieldOrg, GuardStatus } from './useShieldEnvironment';
import { navigate } from '@/router/history';
import { useShellProps } from '@/authedApp/useShellProps';
import { useComplianceAvailable } from '@/components/licensing/privacyCompliance';
import { homeOrgIdOf, isPlatformAdmin } from '@/utils/adminAccess';
import usePermissionCheck, { type PermissionUser } from '@/hooks/usePermissionCheck';
import { useViewport } from '@/hooks/useViewport';
import { newTabAddress } from '@/router/inAppLinks';

/**
 * One organisation's Privacy Shield, as an editor.
 *
 * A shell: the header (with the path strip inside it), the org picker, the
 * load-error state and the save bar. Every control lives in `tabs/`, and all state lives
 * in `useOrgShield`.
 *
 * ── Why the tab is a QUERY PARAM and not a path segment ───────────────────
 * This component is mounted twice, on two unrelated routes: the org settings
 * page (/app/admin/security/guardrails) and the admin console
 * (/app/admin/security/guardrails/organisations). `useUrlTab` writes a PATH,
 * so a tab click in the admin console would navigate the console out of
 * itself. On the settings side it would also fight `AdvancedSettings`, which
 * pushState's its own 3-segment URL whenever the pathname differs — and
 * `useUrlTab` only re-reads on `popstate`, which pushState does not fire, so
 * the strip and the URL would silently disagree.
 *
 * A query param rides on whatever pathname is current, is invisible to both
 * route parsers, and still survives a bookmark and the back button.
 * `guardrailsRoutes.js` already writes this rule down for this very console.
 *
 * @param {object}  [props]
 * @param {string|null}  [props.orgId]    The organisation to edit. Required unless
 *   `allowOrgPicker` is set — see useOrgShield for why guessing is forbidden.
 * @param {boolean} [props.allowOrgPicker] Render a visible org picker and default to
 *   the first organisation. Admin view only; never in an embedded context,
 *   where a guess would be both invisible and writable.
 * @param {boolean} [props.readOnly]       Render every control disabled and hide Save.
 * @param {Function}[props.onSaved]        Called after a successful save.
 * @param {string|null} [props.urlParam]   Query param carrying the active tab.
 *   `null` opts out of URL sync entirely — for hosts that own the URL already.
 * @param {boolean} [props.showActivityTab] Offer the "What happened" monitoring tab.
 *   Default OFF. The monitoring endpoints answer for the SESSION's organisation
 *   unless a platform admin names one with `?orgId`, so a mount that can show
 *   an organisation other than the caller's own must pass `activityOrgId` too,
 *   or the tab would show the wrong organisation's activity.
 * @param {string|null} [props.activityOrgId] The organisation the activity tab reads
 *   (a platform admin's choice); null = the caller's own.
 */
interface OrgShieldEditorProps {
    orgId?: string | null;
    allowOrgPicker?: boolean;
    readOnly?: boolean;
    onSaved?: () => void;
    urlParam?: string;
    showActivityTab?: boolean;
    activityOrgId?: string | null;
}

function useShieldNavigation(selectedOrgId: string) {
    const { user } = useShellProps({ user: null as (PermissionUser & Record<string, unknown>) | null });
    const permitted = usePermissionCheck(user, 'admin_compliance');
    const hasCompliance = useComplianceAvailable();
    const { isMobile } = useViewport();
    const goToCompliance = hasCompliance && permitted && selectedOrgId && selectedOrgId === homeOrgIdOf(user)
        ? () => navigate(isMobile ? '/app/settings/organisation/compliance' : '/app/admin/compliance')
        : undefined;
    function afterDisable() {
        if (isPlatformAdmin(user) || selectedOrgId !== homeOrgIdOf(user)) return;
        if (goToCompliance) goToCompliance();
        else navigate(isMobile ? '/app/settings' : '/app/admin', { replace: true });
    }
    return { isMobile, goToCompliance, afterDisable };
}

function hasSaveNotes(result: ShieldSaveResult) {
    return !!(result.clamped?.length || result.termErrors?.length || result.typeErrors?.length);
}

function OrgShieldEditor(props: OrgShieldEditorProps) {
    if (!props.orgId && !props.allowOrgPicker) return null;
    return <ShieldTarget {...props} />;
}

// The environment is shared across the picker. Each organisation owns a
// separate form, including its raw document, test examples and pending edits.
function ShieldTarget(props: OrgShieldEditorProps) {
    const environment = useShieldEnvironment();
    const [picked, setPicked] = React.useState('');
    const target = props.orgId || picked || environment.orgList[0]?.id || '';
    return <ShieldForm key={target} {...props} target={target} onSelect={setPicked} environment={environment} />;
}

interface ShieldFormProps extends OrgShieldEditorProps {
    target: string;
    onSelect: (id: string) => void;
    environment: ShieldEnvironment;
}

const ShieldForm = ({
    target, onSelect, environment, orgId = null, allowOrgPicker = false,
    readOnly = false, onSaved, urlParam = 'tab', showActivityTab = false, activityOrgId = null,
}: ShieldFormProps) => {
    const { t } = useTranslation();
    // 'pii_tokenize' unlocks the Tokenize action; 'web_search_guard' unlocks the
    // Web Search Guard block and external tool-call blocking. Both Enterprise —
    // the backend clamps regardless, this only avoids offering what won't stick.
    const { hasFeature: hasLicenseFeature, upgradeUrl } = useLicenseContext();
    const canTokenizePii = hasLicenseFeature('pii_tokenize');
    const canUseWebSearchGuard = hasLicenseFeature('web_search_guard');
    const canSeeActivity = hasLicenseFeature('advanced_usage_monitoring');
    // "Your own data" (Enterprise). Without it the tab shows the migrated
    // legacy terms read-only, with Remove as the only change.
    const canUseCustomData = hasLicenseFeature('custom_data_types');

    const [rawTab, setRawTab] = useUrlQueryParam(urlParam || 'tab');
    // Never trust the URL, and never NORMALISE it on mount: writing
    // `?tab=overview` on every render would litter the admin console's URL and
    // race its own replaceState. Only a click writes.
    // The valid-id set depends on the mount: `?tab=activity` on a mount that
    // does not offer the tab falls back to Overview instead of rendering a
    // wrong-organisation monitoring pane (see orgShieldTabs.ts).
    const tabIds = showActivityTab ? ALL_TAB_IDS : TAB_IDS;
    const activeTab = normaliseTab(rawTab ?? DEFAULT_TAB, tabIds);
    const [localTab, setLocalTab] = React.useState(DEFAULT_TAB);
    const tab = urlParam ? activeTab : localTab;
    const setTab = urlParam ? (id: string) => setRawTab(id) : setLocalTab;

    const shield = useOrgShield({ selectedOrgId: target, onSelect, env: environment });
    const { isMobile, goToCompliance, afterDisable } = useShieldNavigation(shield.selectedOrgId);
    const {
        loading, shieldLoading, saving, message,
        loadError, isDirty, dirtyStages, canSave, saved,
        orgList, selectedOrgId, selectOrg,
        hasEuModelsConfigured, hasWebSearchEnabled,
        guardStatus, guardCheckedAt, meta,
        categories: PII_CATEGORIES_LIST,
        save, discard, toggleToolPiiCat, setToolPiiCats, confirm, confirmDialog, fields: f,
    } = shield;

    const licence = useMemo(
        () => ({ canTokenizePii, canUseWebSearchGuard, canUseCustomData, upgradeUrl }),
        [canTokenizePii, canUseWebSearchGuard, canUseCustomData, upgradeUrl],
    );
    const env = useMemo(() => ({ hasEuModelsConfigured, hasWebSearchEnabled }), [hasEuModelsConfigured, hasWebSearchEnabled]);

    // The last 30 days in numbers, for the panes that judge a setting against
    // what actually happened (see activity/useShieldEvidence.ts). Only on the
    // mount that offers the activity pane — its endpoints read the SESSION's
    // organisation — and only on a plan that has them. `null` = unknown.
    const showActivity = showActivityTab && canSeeActivity;
    const evidence = useShieldEvidence({ enabled: showActivity, orgId: activityOrgId });
    const egress = useMemo(() => (evidence ? {
        piiNonEuCount: evidence.piiNonEuCount,
        toolPii: toolGapCount(evidence),
        piiCategories: evidence.topToolKinds.map(id => PII_CATEGORIES_LIST.find(c => c.id === id)?.label || id),
    } : null), [evidence, PII_CATEGORIES_LIST]);

    const posture = useMemo(
        () => derivePosture(f, { categories: PII_CATEGORIES_LIST, env, licence, guard: guardStatus, egress }),
        [f, PII_CATEGORIES_LIST, env, licence, guardStatus, egress],
    );

    // Which of the org's own types the server refused on the last save. Kept
    // so the offending ROWS can be flagged: the server saves the valid types
    // and reports the rest, so a partial save used to read as a clean one.
    const [typeErrors, setTypeErrors] = React.useState<TypeErrorEntry[]>([]);

    const [howItWorks, setHowItWorks] = React.useState(false);

    const handleSave = async () => {
        const turningOff = saved?.enabled === true && !f.enabled;
        if (turningOff && !await confirm({
            title: t('privacy_compliance.disable_title', 'Turn off protection for this organisation?'),
            description: t('privacy_compliance.disable_info', 'This stops the organisation’s checks and removes Privacy Shield from its menu. A server administrator can turn it back on. Personal and platform rules may still apply.'),
            confirmLabel: t('privacy_compliance.disable_save', 'Turn off and save'),
            destructive: true,
        })) return;
        if (!shield.isCurrent()) return;
        const result = await save();
        if (!shield.isCurrent()) return;
        setTypeErrors((result.typeErrors || []) as TypeErrorEntry[]);
        if (result.ok) {
            // A clamp or a rejected type means the save landed but not exactly
            // as asked. Reporting that as a plain success is how an admin ends
            // up believing a pattern is in force when it never compiled.
            if (hasSaveNotes(result)) {
                toast.info(t('admin.guard_saved_with_notes', 'Saved, with notes — see the message below.'));
            } else {
                toast.success(t('admin.guard_saved'));
            }
            onSaved?.();
            if (turningOff) afterDisable();
        } else {
            toast.error(result.error || 'Failed to save.');
        }
    };

    if (loading) {
        return <div className={cx('p-4 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin.shield_loading')}</div>;
    }

    // The path strip, each step carrying its own read-out (orgShieldStrip.ts).
    const tabItems = buildStripItems({
        f,
        total: PII_CATEGORIES_LIST.length,
        posture,
        licence,
        guard: guardStatus,
        canSeeActivity,
        showActivityTab,
        t,
    });
    // It only exists once there is a document to navigate.
    const noOrgs = !selectedOrgId && orgList.length === 0;
    const strip = noOrgs || loadError || shieldLoading ? null : (
        <ShieldPipeline
            items={tabItems}
            compact={isMobile}
            value={tab}
            onChange={setTab}
            ariaLabel={t('admin.shield_tabs_label', 'Privacy Shield sections')}
        />
    );

    const diagnoseGuard = () => {
        // The installer lives in the platform-admin console, which an org
        // admin may not be able to open — so this is a link, not a promise,
        // and the row's hint has already said what the condition means.
        window.open(newTabAddress('/app/admin/security/guardrails'), '_blank', 'noopener');
    };

    return (
        // A full-height column: the header and the strip pin to the top, the
        // save bar to the bottom, and the pane between them scrolls. The old
        // layout let the whole page scroll, so on the category grid the Save
        // button was three screens below the thing you had just changed.
        <div className="w-full h-full flex flex-col min-h-0 animate-fadeIn">
            <OrgShieldEditorShieldHeader orgList={orgList} selectedOrgId={selectedOrgId} guardStatus={guardStatus} guardCheckedAt={guardCheckedAt} strip={strip} t={t} allowOrgPicker={allowOrgPicker} orgId={orgId} selectOrg={selectOrg} setHowItWorks={setHowItWorks} />

            {/* A pinned organisation remains editable when the picker list is empty. */}
            {noOrgs ? (
                <div className="m-6">
                    <EmptyState
                        icon={Building2}
                        message={t('admin.shield_no_orgs', 'No organisations found. Create one under Admin → Organisations first.')}
                    />
                </div>
            ) : loadError ? (
                <ShieldLoadError status={loadError.status} t={t} />
            ) : shieldLoading ? (
                <div className={cx('py-8 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin.shield_loading')}</div>
            ) : (
                <>
                    {message?.type === 'warning' && (
                        <ShieldClampBanner text={message.text} tabs={message.tabs} onGoTo={setTab} t={t} />
                    )}

                    <div
                        id="org-shield-panel"
                        role={isMobile ? 'region' : 'tabpanel'}
                        aria-label={tabItems.find(item => item.id === tab)?.label}
                        className="flex-1 min-h-0 overflow-y-auto px-3 md:px-6 py-4 [@media(max-height:780px)]:py-3"
                    >
                        {/* Capped and centred, and the container every pane
                            lays itself out against — see shieldLayout.ts. */}
                        <ShieldPane
                            tab={tab} f={f} posture={posture} guard={guardStatus} meta={meta} readOnly={readOnly} evidence={evidence}
                            showActivity={showActivity} showActivityTab={showActivityTab} licence={licence} env={env} t={t} onGoTo={setTab}
                            onDiagnoseGuard={diagnoseGuard} onOpenCompliance={goToCompliance} categories={PII_CATEGORIES_LIST}
                            orgId={selectedOrgId} typeErrors={typeErrors} toggleToolPiiCat={toggleToolPiiCat} setToolPiiCats={setToolPiiCats}
                            canSeeActivity={canSeeActivity} upgradeUrl={upgradeUrl} saved={saved} activityOrgId={activityOrgId}
                        />
                    </div>

                    {/* The save bar belongs to the CONFIG panes; Activity is
                        read-only evidence. */}
                    {!readOnly && tab !== 'activity' && (
                        <ShieldSaveBar
                            isDirty={isDirty}
                            dirtyStages={dirtyChips(dirtyStages, t)}
                            // The amber clamp note has its own banner above the
                            // pane; repeating it down here would say the same
                            // thing twice on one screen.
                            message={message?.type === 'warning' ? null : message}
                            saving={saving}
                            canSave={canSave}
                            onSave={handleSave}
                            onDiscard={discard}
                            onGoTo={setTab}
                            t={t}
                        />
                    )}
                </>
            )}

            <HowItWorksPanel
                open={howItWorks}
                onClose={() => setHowItWorks(false)}
                guard={guardStatus}
                onGoTo={setTab}
                t={t}
            />
            {confirmDialog}
        </div>
    );
};

export default OrgShieldEditor;

function OrgShieldEditorShieldHeader({ orgList, selectedOrgId, guardStatus, guardCheckedAt, strip, t, allowOrgPicker, orgId, selectOrg, setHowItWorks }: { orgList: ShieldOrg[]; selectedOrgId: string; guardStatus: GuardStatus | null; guardCheckedAt: number | null; strip: React.JSX.Element | null; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; allowOrgPicker: boolean; orgId: string | null; selectOrg: (orgId: string) => Promise<void>; setHowItWorks: React.Dispatch<React.SetStateAction<boolean>>; }) {
    return <ShieldHeader
        orgName={orgList.find(o => o.id === selectedOrgId)?.name}
        guard={guardStatus}
        guardCheckedAt={guardCheckedAt}
        strip={strip}
        t={t}
    >
        {/* The org picker — never shown when the org is pinned by the
            caller: offering a choice the prop then overrides is worse
            than offering none. */}
        {orgList.length > 1 && allowOrgPicker && !orgId && (
            <>
                <label htmlFor="org-shield-org" className="sr-only">{t('admin.shield_org_label')}</label>
                <Select
                    id="org-shield-org"
                    value={selectedOrgId}
                    onChange={e => selectOrg(e.target.value)}
                >
                    {orgList.map(org => (
                        <option key={org.id} value={org.id}>{org.name}</option>
                    ))}
                </Select>
            </>
        )}
        {/* Opens IN the app. It used to be a link to docs.beeflow.nl,
            which leaves a screen that may hold unsaved edits, is
            unreachable on an air-gapped self-host, and described an
            older version of this very page. */}
        <Button variant="secondary" size="sm" icon={BookOpen} onClick={() => setHowItWorks(true)}>
            <span className="max-md:sr-only">{t('admin.shield_how_this_works', 'How this works')}</span>
        </Button>
    </ShieldHeader>;
}
