import { useLayoutEffect, useRef, useState } from 'react';
import { Building2 } from 'lucide-react';
import useShieldEvidence from './activity/useShieldEvidence';
import { dirtyChips } from './orgShieldStrip';
import { ALL_TAB_IDS, DEFAULT_TAB, TAB_IDS, normaliseTab } from './orgShieldTabs';
import HowItWorksPanel from './parts/HowItWorksPanel';
import ShieldClampBanner from './parts/ShieldClampBanner';
import ShieldLanding from './parts/ShieldLanding';
import ShieldLoadError from './parts/ShieldLoadError';
import ShieldPane from './parts/ShieldPane';
import ShieldPolicyHeader from './parts/ShieldPolicyHeader';
import ShieldPolicyReview from './parts/ShieldPolicyReview';
import ShieldSaveBar from './parts/ShieldSaveBar';
import ShieldSettings from './parts/ShieldSettings';
import useOrgShield from './useOrgShield';
import { useShieldReviewState } from './useShieldReviewState';
import useShieldEnvironment, { type ShieldEnvironment } from './useShieldEnvironment';
import { useTranslation } from '@/hooks/useTranslation';
import { useUrlQueryParam } from '@/hooks/useUrlTab';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { cx, FOCUS_RING_INSET, TEXT_MD } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { Select } from '@/ui/fields';
import { useShellProps } from '@/authedApp/useShellProps';
import { homeOrgIdOf, isPlatformAdmin } from '@/utils/adminAccess';
import type { PermissionUser } from '@/hooks/usePermissionCheck';

interface OrgShieldEditorProps {
    orgId?: string | null;
    allowOrgPicker?: boolean;
    readOnly?: boolean;
    onSaved?: () => void;
    urlParam?: string | null;
    showActivityTab?: boolean;
    activityOrgId?: string | null;
}

export default function OrgShieldEditor(props: OrgShieldEditorProps) {
    if (!props.orgId && !props.allowOrgPicker) return null;
    return <ShieldTarget {...props} />;
}

// The picker shares environment reads. Key the form so each organisation
// owns its document, tests, activity filters and tentative edits.
function ShieldTarget(props: OrgShieldEditorProps) {
    const environment = useShieldEnvironment();
    const [picked, setPicked] = useState('');
    const target = props.orgId || picked || environment.orgList[0]?.id || '';
    return <ShieldForm key={target} {...props} target={target} onSelect={setPicked} environment={environment} />;
}

interface ShieldFormProps extends OrgShieldEditorProps {
    target: string;
    onSelect: (id: string) => void;
    environment: ShieldEnvironment;
}

// Shield also mounts under the platform console; query tabs work on both paths.
function useShieldPanels(urlParam: string | null, allowActivity: boolean) {
    const [rawTab, setRawTab] = useUrlQueryParam(urlParam || 'tab');
    const [localTab, setLocalTab] = useState(DEFAULT_TAB);
    const tab = normaliseTab(urlParam ? rawTab : localTab, allowActivity ? ALL_TAB_IDS : TAB_IDS);
    const setTab = urlParam ? setRawTab : setLocalTab;
    const [activityVisited, setActivityVisited] = useState(tab === 'activity');
    if (tab === 'activity' && !activityVisited) setActivityVisited(true);

    const pane = useRef<HTMLDivElement>(null);
    const positions = useRef<Record<string, number>>({});
    useLayoutEffect(() => {
        if (pane.current) pane.current.scrollTop = positions.current[tab] || 0;
    }, [tab]);
    const rememberScroll = (top: number) => { positions.current[tab] = top; };
    return { tab, setTab, activityVisited, pane, rememberScroll };
}

type SessionUser = PermissionUser & Record<string, unknown> & { organizationName?: string; organisationName?: string };

function ShieldForm({
    target, onSelect, environment, orgId, allowOrgPicker,
    readOnly = false, onSaved, urlParam = 'tab', showActivityTab = false, activityOrgId = null,
}: ShieldFormProps) {
    const { t } = useTranslation();
    const shield = useOrgShield({ selectedOrgId: target, onSelect, env: environment });
    if (shield.loading) return <ShieldLoading />;
    if (!shield.selectedOrgId && shield.orgList.length === 0) {
        return (
            <div className="m-6">
                <EmptyState icon={Building2} message={t('admin.shield_no_orgs', 'No organisations found. Create one under Admin → Organisations first.')} />
            </div>
        );
    }
    return (
        <div className="flex h-full min-h-0 w-full flex-col animate-fadeIn">
            {allowOrgPicker && !orgId && <ShieldOrgPicker shield={shield} />}
            {shield.loadError && <ShieldLoadError status={shield.loadError.status} t={t} />}
            {shield.shieldLoading && <ShieldLoading />}
            {!shield.loadError && !shield.shieldLoading && shield.saved && (
                <ShieldDocument shield={shield} target={target} readOnly={readOnly} onSaved={onSaved}
                    urlParam={urlParam} showActivityTab={showActivityTab} activityOrgId={activityOrgId} />
            )}
            {shield.confirmDialog}
        </div>
    );
}

type LoadedShield = ReturnType<typeof useOrgShield>;

function ShieldOrgPicker({ shield }: { shield: LoadedShield }) {
    const { t } = useTranslation();
    const { orgList, selectedOrgId, selectOrg } = shield;
    if (orgList.length <= 1) return null;
    return (
        <div className="px-3 md:px-8">
            <label htmlFor="org-shield-org" className="sr-only">{t('admin.shield_org_label', 'Organisation')}</label>
            <Select id="org-shield-org" value={selectedOrgId} onChange={event => void selectOrg(event.target.value)}>
                {orgList.map(org => <option key={org.id} value={org.id}>{org.name ?? org.id}</option>)}
            </Select>
        </div>
    );
}

function useShieldMonitoring(target: string, activityOrgId: string | null, showActivityTab: boolean) {
    const { user } = useShellProps({ user: null as SessionUser | null });
    const home = homeOrgIdOf(user);
    const platformAdmin = isPlatformAdmin(user);
    return {
        sessionOrgName: home === target && (user?.organisationName || user?.organizationName),
        allowed: showActivityTab && (!activityOrgId || activityOrgId === target) && (!user || home === target || platformAdmin),
        orgId: activityOrgId || (platformAdmin ? target : null),
    };
}

function ShieldDocument({ shield, target, readOnly, onSaved, urlParam, showActivityTab, activityOrgId }: {
    shield: LoadedShield;
    target: string;
    readOnly: boolean;
    onSaved?: () => void;
    urlParam: string | null;
    showActivityTab: boolean;
    activityOrgId: string | null;
}) {
    const { t } = useTranslation();
    const { upgradeUrl } = useLicenseContext();
    const monitoring = useShieldMonitoring(target, activityOrgId, showActivityTab);
    const activityAllowed = monitoring.allowed && shield.capabilities.advanced_usage_monitoring;
    const panels = useShieldPanels(urlParam, activityAllowed);
    const { tab, setTab, activityVisited, pane, rememberScroll } = panels;
    const { capabilities, saving, message, orgList, guardStatus } = shield;
    const licence = {
        canTokenizePii: capabilities.pii_tokenize,
        canUseWebSearchGuard: capabilities.web_search_guard,
        canUseCustomData: capabilities.custom_data_types,
        upgradeUrl: upgradeUrl ?? undefined,
    };
    const { evidence, failed } = useShieldEvidence({ enabled: activityAllowed, orgId: monitoring.orgId });
    const organisation = orgList.find(org => org.id === target)?.name || monitoring.sessionOrgName || target;
    const { review, setReview, typeErrors, apply } = useShieldReviewState(shield, t, onSaved);
    const [howItWorks, setHowItWorks] = useState(false);
    const [focusExternal, setFocusExternal] = useState(false);
    const manageButton = useRef<HTMLButtonElement>(null);
    const returnFocus = useRef(false);

    useLayoutEffect(() => {
        if (!returnFocus.current) return;
        returnFocus.current = false;
        if (tab === 'overview') manageButton.current?.focus();
        if (tab === 'detection') pane.current?.focus();
    }, [tab, pane]);

    function goTo(id: string) {
        setFocusExternal(false);
        returnFocus.current = id !== tab && (id === 'overview' || id === 'detection');
        setTab(id);
    }

    return (
        <>
            <div className="flex min-h-0 flex-1 flex-col" inert={review !== null}>
                <ShieldPolicyHeader shield={shield} readonly={readOnly} tab={tab} manageButton={manageButton} onGoTo={goTo} />
                {message?.type === 'warning' && <ShieldClampBanner text={message.text} tabs={message.tabs} onGoTo={goTo} t={t} />}

                <div
                    ref={pane} id="org-shield-panel" role="region" tabIndex={-1} aria-label={t('admin.shield_tabs_label', 'Privacy Shield sections')}
                    className={cx('min-h-0 flex-1 overflow-y-auto scroll-py-4 px-3 py-4 md:px-8 focus:not-focus-visible:outline-none', FOCUS_RING_INSET)}
                    onScroll={event => rememberScroll(event.currentTarget.scrollTop)}
                >
                    {tab === 'overview' && (
                        <ShieldLanding shield={shield} evidence={evidence} failed={failed} activityAvailable={monitoring.allowed}
                            onRules={() => { setFocusExternal(true); setTab('settings'); }} onActivity={() => goTo('activity')} />
                    )}
                    {tab === 'settings' && (
                        <ShieldSettings shield={shield} readOnly={readOnly} organisation={organisation}
                            focusExternal={focusExternal} onGoTo={goTo} onHelp={() => setHowItWorks(true)} t={t} />
                    )}
                    <ShieldPane tab={tab} shield={shield} readOnly={readOnly || saving} evidence={evidence}
                        licence={licence} onGoTo={goTo} t={t}
                        activityVisited={activityVisited && activityAllowed} activityOrgId={monitoring.orgId} typeErrors={typeErrors} />
                </div>
                <ShieldDocumentActions shield={shield} tab={tab} readOnly={readOnly}
                    onClose={() => goTo('overview')} onReview={setReview} onGoTo={goTo} />
            </div>
            <HowItWorksPanel open={howItWorks} onClose={() => setHowItWorks(false)} guard={guardStatus} onGoTo={goTo} t={t} />
            <ShieldPolicyReview action={review} shield={shield} organisation={organisation}
                onCancel={() => setReview(null)} onConfirm={() => void apply()} t={t} />
        </>
    );
}

function ShieldDocumentActions({ shield, tab, readOnly, onClose, onReview, onGoTo }: {
    shield: LoadedShield;
    tab: string;
    readOnly: boolean;
    onClose: () => void;
    onReview: (action: 'apply' | 'discard') => void;
    onGoTo: (tab: string) => void;
}) {
    const { t } = useTranslation();
    if (readOnly || tab === 'overview' || tab === 'activity') return null;
    const { saving, message, isDirty, canSave, saved, hasDraft, versioned, discard, fields } = shield;
    const canDiscardDraft = saved?.enabled === false && hasDraft && canSave;
    return (
        <ShieldSaveBar
            isDirty={isDirty} dirtyStages={dirtyChips(shield.dirtyStages, t)} onGoTo={onGoTo} message={message?.type === 'warning' ? null : message}
            saving={saving} canSave={canSave && (isDirty || !versioned)}
            onSave={() => onReview('apply')} onDiscard={discard} onClose={onClose}
            onDiscardDraft={canDiscardDraft ? () => onReview('discard') : undefined}
            dangerous={saved?.enabled === true && !fields.enabled}
            saveLabel={t('privacy_compliance.review_changes', 'Review changes')} t={t}
        />
    );
}

function ShieldLoading() {
    const { t } = useTranslation();
    return <p className={cx('p-4 text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin.shield_loading', 'Loading settings...')}</p>;
}
