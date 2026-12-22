/**
 * ComplianceHub — the Compliance Center shell (redesign, Sep 2026;
 * artboards Compliance.dc.html 1a–1h + 'Compliance Rail.dc.html').
 *
 * One rail, one header, one page, framed by ComplianceDesktop (or
 * ComplianceMobile on a phone). The rail (ComplianceRail) lists frameworks,
 * registers and admin as grouped rows with live counts; the header
 * (ComplianceHeader) is one 56 px row with the section's tabs under it,
 * drawn from a per-section spec; the page comes from data/pages.jsx, which hands every page ONE props
 * object — `{ section, tab, onTab, navigate, focusId, exportsEnabled, dl,
 * isMobile, data }` — and adapts the legacy pages that have not been rewritten
 * yet onto their old prop names.
 *
 * Navigation contract (pinned by ComplianceHub.nav.test.jsx and consumed by
 * pages/settings/complianceNavAdapter.js): the hub EMITS
 * `admin/compliance/<canonical section>[/<encoded id>][?tab=<tab>]` through
 * `onNavigate(path, { replace? })`, whatever host it sits in. Old ids
 * (`iso_soa`, `iso_audit`, …) are accepted as `activeSection` and resolve to
 * their canonical row (sections.js), so a bookmark from before the redesign
 * still opens the right page; a `?tab=` that moved to another section
 * (`legacyTabs`) is redirected there once. Header tabs live in `?tab=`
 * (data/actions.js) — no history entries. `navigate(section, id, tab)` sets
 * the tab state itself (the demo host has no URL) AND carries it in the path
 * (the Settings host pushes a new URL, which the tab state re-reads).
 *
 * A page with unsaved edits calls `setLeaveGuard(fn)`; `navigate` (and so the
 * rail) first awaits `fn()` and stays put when it resolves false. The guard is
 * dropped whenever the section changes.
 *
 * Setup has ONE path: the Overview page renders the inline setup card from
 * `core.setupOpen` — no banner, no hero, no modal.
 *
 * Phone widths render <ComplianceMobile/> (a lazy chunk another stream
 * delivers); while it is absent the desktop layout renders, so the hub is
 * never blank.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useComplianceControls } from '@/api/queries/complianceControls';
import { useViewport } from '@/hooks/useViewport';
import { movedTab, resolveSection, sectionById, SECTIONS_WITH_PICKERS, type Section } from './sections';
import { API, downloadUrl } from '@/api/complianceApi';
import { compliancePath, useUrlQueryParam } from './data/actions';
import useComplianceCore from './data/useComplianceCore';
import useComplianceCounts from './data/useComplianceCounts';
import { licensedSection, type CheckPolicy } from './data/checkAvailability';
import {
    useComplianceAttention, useComplianceDeadlines, useFrameworks, useCalendar,
} from './data/aggregates';
import { useDpia, useIncidents, useSoa, usePolicies, useConnectors, useRisks, useAudit, useTraining, useAccessAudit, useOrgUsers } from './data/registers';
import { useDsr } from './data/useDsr';
import { useRopa } from './data/useRopa';
import { pageFor } from './data/pages';
import ComplianceDesktop from './ComplianceDesktop';
import AiActLadderModal from './ladder/AiActLadderModal';
import { ladderTarget, type LadderTarget } from './ladder/ladderTarget';
import type { HeaderCtx } from './header/registerSpecs';
import type { HubHeaderCtx } from './ComplianceHeader';
import type ComplianceMobile from './ComplianceMobile';
import { useShellProps } from '@/authedApp/useShellProps';
import { Scale } from 'lucide-react';
import { EmptyState } from '@/ui/EmptyState';
import { useTranslation } from '@/hooks/useTranslation';

/** The hub's one way to move: a section, an optional item and tab; `replace` rewrites the history entry. */
type NavigateTo = (sectionId: string, subId?: string | null, nextTab?: string | null, opts?: { replace?: boolean }) => void;
/** What a page hands up through setHeaderActions (registerSpecs documents the keys). */
type HeaderActions = Pick<HeaderCtx, 'onCaptureRequest' | 'onRecordIncident' | 'onRecordVulnerability' | 'onAddRisk' | 'onSeedRisks'
    | 'onMarkRopaReviewed' | 'onRegenerateRopa' | 'ropaBusy' | 'portabilityCoverage' | 'onRefreshPortability'
    | 'onAddFramework' | 'onRefreshMachinery' | 'primaryAction'>;
type MobileProps = React.ComponentProps<typeof ComplianceMobile>;

interface ComplianceHubProps {
    user?: { organizationId?: string | null };
    activeSection?: string;
    focusCheckId?: string | null;
    onNavigate?: (path: string, opts?: { replace?: boolean }) => void;
    exportsEnabled?: boolean;
    onBack?: (() => void) | null;
}

type LadderState = { kind: string; target: LadderTarget | null } | null;

function HubLadder({ ladder, onClose }: { ladder: LadderState; onClose: () => void }) {
    if (!ladder) return null;
    return <AiActLadderModal open kind={ladder.kind} target={ladder.target} onClose={onClose} />;
}

/**
 * The Compliance Center works on the signed-in account's own organisation
 * (the server reads the home organisation and answers 403 `no_organisation`
 * without one). An account outside any organisation, a platform admin on a
 * shared server, gets that said once instead of a hub of failed reads.
 */
function NoOrganisation() {
    const { t } = useTranslation();
    return (
        <div className="h-full" data-testid="compliance-no-org">
            <EmptyState
                icon={Scale}
                title={t('admin_no_org.compliance_title', 'No organisation to check')}
                message={t('admin_no_org.compliance_desc', 'The Compliance Center works on your own organisation, and this account is not in one. Open it with an account of the organisation you want to check.')}
            />
        </div>
    );
}

function RestrictedSection({ pending }: { pending: boolean }) {
    const { t } = useTranslation();
    return <EmptyState icon={Scale} message={pending
        ? t('compliance.controls_loading', 'Reading check status…')
        : t('compliance.section_licence_required', 'This section requires a framework licence')} />;
}

function useIsoRegisters(active: string, policy: CheckPolicy | undefined, bump: () => void) {
    const licensed = licensedSection(policy, 'iso');
    const options = (id: string) => ({ enabled: licensed && active === id, onChanged: bump });
    return {
        soa: useSoa(options('soa')),
        policies: usePolicies(options('policies')),
        connectors: useConnectors(options('connectors')),
        risks: useRisks(options('risks')),
        audit: useAudit(options('audits')),
        training: useTraining(options('training')),
    };
}

export default function ComplianceHub(props: ComplianceHubProps) {
    const { user } = useShellProps({ user: props.user });
    // No session user (a test or kit host) keeps the hub: only a known account without an organisation is refused.
    if (user && !user.organizationId) return <NoOrganisation />;
    return <ComplianceHubInner {...props} organizationId={user?.organizationId ?? null} />;
}

function ComplianceHubInner({ organizationId, activeSection = 'overview', focusCheckId = null, onNavigate: onNavigateProp, exportsEnabled = true, onBack = null }: ComplianceHubProps & { organizationId: string | null }) {
    // Inside the app shell the navigation comes from context; a host outside
    // it (a test, a kit) still hands it as a prop.
    const { onNavigate } = useShellProps({ onNavigate: onNavigateProp });
    const { isMobile } = useViewport();
    const active = resolveSection(activeSection);
    const section = sectionById(active);
    const { currentTab, setTab, navigate, setLeaveGuard } = useHubNavigation({ active, section, focusCheckId, onNavigate });

    const dl = useCallback((url: string) => downloadUrl(exportsEnabled, url), [exportsEnabled]);
    // Pages own their modals; the header's primary just needs a handle. A page
    // calls setHeaderActions({ onCaptureRequest }) once mounted (see pages.jsx).
    const [headerActions, setHeaderActions] = useState<HeaderActions>({});
    const [ladder, setLadder] = useState<{ kind: string; target: LadderTarget | null } | null>(null);

    // ── Data ──
    const counts = useComplianceCounts({ enabled: true });
    const bump = counts.bump;
    const policy = useComplianceControls(organizationId);
    const sectionPolicy = organizationId ? policy : undefined;
    const sectionAccess = licensedSection(sectionPolicy, active);
    const core = useComplianceCore({ onChanged: bump });
    const refreshCore = core.refresh;
    const showSetup = core.setupOpen;

    const isActive = (...ids: string[]) => ids.includes(active);
    const attention = useComplianceAttention({ enabled: active === 'overview' });
    const frameworks = useFrameworks({ enabled: true, onChanged: () => { bump(); refreshCore(); } });
    const calendar = useCalendar({ enabled: isActive('overview', 'frameworks') || !!section.regulation });

    const dsr = useDsr({ enabled: isActive('dsr', 'overview', 'kb_query_log'), onChanged: bump, refreshCore });
    const incidents = useIncidents({ enabled: isActive('incidents', 'overview'), onChanged: bump, refreshCore });
    const vulnerabilities = useIncidents({ enabled: active === 'vulnerabilities', onChanged: bump, refreshCore, kind: 'vulnerability' });
    const deadlines = useComplianceDeadlines({ enabled: active === 'overview', requests: dsr.requests, incidents: incidents.incidents });
    const ropa = useRopa({ enabled: active === 'ropa', onChanged: bump, refreshCore });
    const dpia = useDpia({ enabled: active === 'dpia', onChanged: bump, refreshCore });
    const { soa, policies, connectors, risks, audit, training } = useIsoRegisters(active, sectionPolicy, bump);
    const accessAudit = useAccessAudit({ enabled: active === 'access_log' });
    const { orgUsers } = useOrgUsers({ enabled: showSetup || SECTIONS_WITH_PICKERS.includes(active) });

    const data = useMemo(() => ({
        core, policy: sectionPolicy, counts: counts.counts, countsFailed: counts.failed, bump,
        attention, deadlines, frameworks, calendar, orgUsers,
        dsr, ropa, dpia, incidents, vulnerabilities, soa, policies, connectors, risks, audit, training, accessAudit,
    }), [core, sectionPolicy, counts.counts, counts.failed, bump, attention, deadlines, frameworks, calendar, orgUsers,
        dsr, ropa, dpia, incidents, vulnerabilities, soa, policies, connectors, risks, audit, training, accessAudit]);

    const pageProps = {
        section, tab: currentTab, onTab: setTab, navigate, onNavigate, focusId: focusCheckId,
        exportsEnabled, dl, api: API, isMobile, data, setHeaderActions, setLeaveGuard,
        // The AI Act ladder is a modal the Frameworks page opens per automation
        // or agent; the hub owns the handle so one implementation serves the
        // page, the automation builder and the agent drawer.
        onOpenLadder: (kind: string, target: unknown, title?: string | null) => setLadder({ kind, target: ladderTarget(target, title) }),
    };
    const page = sectionAccess
        ? React.createElement(pageFor(active) as unknown as React.ComponentType<typeof pageProps>, pageProps)
        : <RestrictedSection pending={policy.loading} />;

    const headerCtx: Partial<HubHeaderCtx> = {
        counts: counts.counts, core, policy: sectionPolicy, frameworks, calendar, dl, api: API,
        dsr, soa, incidents, vulnerabilities, risks, audit, policies, dpia,
        ...headerActions,
        // Until the page hands its own handler up: More frameworks has no tabs any
        // more, so "Add framework" opens the own-frameworks page, as the page does.
        onAddFramework: headerActions.onAddFramework || (active === 'frameworks' ? () => navigate('custom') : null),
    };

    const desktop = <ComplianceDesktop overviewPolicy={!!sectionPolicy} {...{ active, section, currentTab, setTab, navigate, onBack, counts, frameworks, core, exportsEnabled, page, headerCtx }} />;

    if (isMobile) {
        return (
            <div className="h-full flex flex-col" data-testid="compliance-hub" data-layout="mobile">
                <ComplianceMobileGate
                    fallback={desktop}
                    props={{ active, navigate, onBack, data, tab: currentTab, onTab: setTab, exportsEnabled, dl, page, section, headerCtx }} />
                {/* The ladder (artboard 1f) is opened from Frameworks › Per automation,
                    which a phone reaches too — without this the button was a dead control. */}
                <HubLadder ladder={ladder} onClose={() => setLadder(null)} />
            </div>
        );
    }

    return (
        <div className="h-full flex flex-col" data-testid="compliance-hub" data-layout="desktop">
            {desktop}
            <HubLadder ladder={ladder} onClose={() => setLadder(null)} />
        </div>
    );
}

/**
 * The hub's navigation state: the current header tab, `navigate` behind the
 * page's leave guard, and the one-time redirect of a legacy `?tab=`.
 */
interface UseHubNavigationArgs {
    active: string;
    section: Section;
    focusCheckId: string | null;
    onNavigate: ComplianceHubProps['onNavigate'];
}

function useHubNavigation({ active, section, focusCheckId, onNavigate }: UseHubNavigationArgs) {
    const [tab, setTab, setTabLocal] = useUrlQueryParam('tab', section.tabs[0] || null) as [string | null, (next: string | null) => void, (next: string | null) => void];
    const go = useNavigateTo({ active, focusCheckId, onNavigate, setTab, setTabLocal });

    const guardRef = useRef<(() => unknown) | null>(null);
    const setLeaveGuard = useCallback((fn: (() => unknown) | null) => { guardRef.current = typeof fn === 'function' ? fn : null; }, []);
    // A guard belongs to the page that set it; a new section starts unguarded.
    useEffect(() => () => { guardRef.current = null; }, [active]);
    const navigate = useCallback<NavigateTo>((sectionId, subId, nextTab) => {
        const guard = guardRef.current;
        if (!guard) { go(sectionId, subId, nextTab); return; }
        Promise.resolve().then(guard).then(
            (ok) => { if (ok !== false) go(sectionId, subId, nextTab); },
            () => { /* a guard that throws keeps the page — never lose an edit silently */ },
        );
    }, [go]);

    // A `?tab=` that moved to another section (sections.js legacyTabs) — an
    // old bookmark, an e-mailed link, a stored attention target — redirects
    // there, once per arrival, replacing the old URL in the history.
    const moved = movedTab(active, tab);
    const redirected = useRef<string>(null);
    useEffect(() => {
        if (!moved) return;
        const key = `${active}/${focusCheckId ?? ''}?${tab}`;
        if (redirected.current === key) return;
        redirected.current = key;
        go(moved.section, undefined, moved.tab, { replace: true });
    }, [moved, active, focusCheckId, tab, go]);
    const currentTab = !moved && tab !== null && section.tabs.includes(tab) ? tab : (section.tabs[0] || null);
    return { currentTab, setTab, navigate, setLeaveGuard };
}

/**
 * The one way the hub moves: `go(section, id, tab, { replace })`.
 *
 * Same page (section and id unchanged): `setTab` writes the tab onto the
 * current URL, so the host's compare finds nothing to push. Another page: the
 * tab is set in state only and travels in the emitted path, so the host's new
 * URL carries it and the old history entry keeps its own tab. A tab equal to
 * the section's first tab is left out of the path — that is the canonical URL.
 */
interface UseNavigateToArgs {
    active: string;
    focusCheckId: string | null;
    onNavigate: ComplianceHubProps['onNavigate'];
    setTab: (next: string | null) => void;
    setTabLocal: (next: string | null) => void;
}

function useNavigateTo({ active, focusCheckId, onNavigate, setTab, setTabLocal }: UseNavigateToArgs) {
    return useCallback<NavigateTo>((sectionId, subId, nextTab, opts) => {
        const target = resolveSection(sectionId);
        const tabs = sectionById(target).tabs;
        const tabArg = nextTab && nextTab !== tabs[0] ? nextTab : null;
        const samePage = target === active && String(subId ?? '') === String(focusCheckId ?? '');
        if (samePage) setTab(tabArg); else setTabLocal(tabArg || tabs[0] || null);
        const path = compliancePath(target, subId, tabArg);
        if (opts) onNavigate?.(path, opts); else onNavigate?.(path);
    }, [active, focusCheckId, onNavigate, setTab, setTabLocal]);
}

/**
 * The phone frame is its own chunk (FE-9). A build without it must still
 * render the desktop layout, so the import failure is caught, not fatal:
 * undefined = loading, null = no chunk → fallback, else the component.
 */
interface ComplianceMobileGateProps {
    fallback: React.JSX.Element;
    props: MobileProps;
}

function ComplianceMobileGate({ props, fallback }: ComplianceMobileGateProps) {
    const [resolved, setResolved] = useState<React.ComponentType<MobileProps> | null | undefined>(undefined);
    React.useEffect(() => {
        let alive = true;
        import('./ComplianceMobile')
            // Wrapped in an updater: the module's default export IS a function,
            // and setState(fn) would call it as an updater — ComplianceMobile(prev)
            // with no props, which threw on every phone.
            .then((m) => { if (alive) setResolved(() => m?.default || null); })
            .catch(() => { if (alive) setResolved(null); });
        return () => { alive = false; };
    }, []);
    if (resolved === undefined) return null;
    if (resolved === null) return fallback;
    const Mobile = resolved;
    return <Mobile {...props} />;
}
