/**
 * ComplianceMobile — the Compliance Center on a phone (artboard 1h, 390×844).
 *
 * The hub (index.jsx) mounts this chunk through `ComplianceMobileGate` and
 * hands it the SAME data object every page receives, plus the page node it
 * already built for the active section. Nothing is fetched here: the frame
 * is chrome around the hub's state.
 *
 *   ┌ top bar ─ 44px back · 28px kind tile · "Compliance" + "run 09:12 · 7 open" · 44px Play       ┐
 *   │ at HOME (active === 'overview'):                                                             │
 *   │   SegmentedControl  Overview | Frameworks | Registers   ← a VIEW state, not a route          │
 *   │   overview  → MobileHomeOverview (framework rows · needs attention · deadlines ·              │
 *   │               upcoming dates · "Regulatory calendar ›" · "Reports and downloads ›")           │
 *   │   frameworks→ MobileRailList groups=['frameworks']                                          │
 *   │   registers → MobileRailList groups=['registers','admin']                                    │
 *   │ at HOME on the Overview's Calendar or Reports tab:                                           │
 *   │   a 44px back row ("‹ Overview" + the tab's name) + the `page` node                          │
 *   │ in a SECTION:                                                                                │
 *   │   ComplianceHeader layout="phone": title bar + tab menu, then a wrapping action row          │
 *   │   + the `page` node (pages render DataTable's renderCard list on mobile)                     │
 *   └──────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * Back: at home → `onBack` (the settings host closes the detail view); inside
 * a section, or on the Overview's Calendar or Reports tab → home. Every row is
 * ≥ 44px (MOBILE_ROW_CLASS). The subtitle prints only the parts the counts
 * endpoint stated — no "0 open" invented.
 */
import { ChevronLeft, Menu, Play, Scale } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import ComplianceRail from './ComplianceRail';
import React, { useState } from 'react';
import ComplianceHeader, { type HubHeaderCtx } from './ComplianceHeader';
import { countFor } from './data/useComplianceCounts';
import MobileHomeOverview, { type HomeData } from './mobile/MobileHomeOverview';
import MobileRailList from './mobile/MobileRailList';
import { formatClock } from './railMeta';
import { sectionById, type Section } from './sections';
import { checkPauseReason, type CheckPolicy } from './data/checkAvailability';
import { formatDay } from './shared/formatDates';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import SegmentedControl from '../../shared/SegmentedControl';

export const MOBILE_VIEWS = Object.freeze(['overview', 'frameworks', 'registers']);

/**
 * The Overview's tabs a phone opens from the home screen, each with the name
 * its back row prints. The Overview page lays itself out for `isMobile`, so
 * the frame only adds the way back.
 */
const HOME_TABS: Readonly<Record<string, { key: string; en: string }>> = Object.freeze({
    calendar: Object.freeze({ key: 'compliance.mob_calendar_entry', en: 'Regulatory calendar' }),
    reports: Object.freeze({ key: 'compliance.mob_reports_entry', en: 'Reports and downloads' }),
});

const ICON_BUTTON = 'w-11 h-11 grid place-items-center rounded-lg flex-shrink-0 disabled:opacity-40';

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * 'run 09:12 · 7 open' for a run today, 'run 5 Oct 09:12 · 7 open' for one on
 * another day — each half only when the counts stated it; null when neither did.
 */
export function mobileSubtitle(counts: unknown, t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string, { locale, now = Date.now() }: { locale?: string; now?: number } = {}) {
    const parts: string[] = [];
    const at = countFor(counts, 'last_run.at');
    const hhmm = formatClock(at, locale);
    if (hhmm && at) {
        parts.push(sameDay(new Date(at), new Date(now))
            ? t('compliance.rail_meta_run', 'run {time}', { time: hhmm })
            : t('compliance.mob_run_at', 'run {date} {time}', { date: formatDay(at, locale || 'en', now), time: hhmm }));
    }
    const open = countFor(counts, 'attention_open');
    if (typeof open === 'number') parts.push(t('compliance.rail_meta_open', '{n} open', { n: open }));
    return parts.length ? parts.join(' · ') : null;
}

// Props (from ComplianceMobileGate): { active, navigate, onBack, data, tab, onTab,
// exportsEnabled, dl, page, section, headerCtx }. `exportsEnabled`/`dl` are the
// page's concern (the hub already applied them to `page`) — accepted, unused.
interface ComplianceMobileProps {
    active?: string;
    navigate: (sectionId: string, subId?: string | null, tab?: string | null) => void;
    onBack?: (() => void) | null;
    data?: (HomeData & { policy?: CheckPolicy; core?: { runNow?: () => unknown; running?: boolean } | null }) | null;
    tab: string | null;
    onTab?: (tab: string) => void;
    exportsEnabled?: boolean;
    dl?: (url: string) => string | null;
    page?: React.ReactNode | null;
    section?: Section | null;
    headerCtx?: Partial<HubHeaderCtx>;
}

function useHomeSegment(atHome: boolean) {
    const [view, setView] = useState<string>('overview');
    // Coming back home from a section lands on the overview segment again.
    const [prevAtHome, setPrevAtHome] = useState(atHome);
    if (prevAtHome !== atHome) {
        setPrevAtHome(atHome);
        if (!atHome) setView('overview');
    }
    return [view, setView] as const;
}

export default function ComplianceMobile({
    active = 'overview', navigate, onBack = null, data, tab, onTab, page = null, section = null, headerCtx = {}, exportsEnabled,
}: ComplianceMobileProps) {
    const { t, resolvedLocale } = useTranslation();
    const atHome = active === 'overview';
    const homeTab = atHome && tab !== null && Object.hasOwn(HOME_TABS, tab) ? HOME_TABS[tab] : null;
    const sec = section || sectionById(active);
    const [view, setView] = useHomeSegment(atHome);

    const counts = data?.counts || null;
    const core = data?.core || {};
    const subtitle = mobileSubtitle(counts, t, { locale: resolvedLocale });
    const priorityHome = !!data?.policy && atHome && !homeTab;
    const pauseReason = checkPauseReason(data?.policy, t, sec.regulation);
    const canRun = typeof core.runNow === 'function' && !pauseReason;

    const backToStatus = () => onTab?.('status');
    const goBack = () => {
        if (homeTab) backToStatus();
        else if (atHome) onBack?.();
        else navigate?.('overview');
    };

    const segments = [
        { value: 'overview', label: t('compliance.mob_seg_overview', 'Overview') },
        { value: 'frameworks', label: t('compliance.mob_seg_frameworks', 'Frameworks') },
        { value: 'registers', label: t('compliance.mob_seg_registers', 'Registers') },
    ];

    return (
        <div data-testid="compliance-mobile" data-view={homeTab ? 'tab' : atHome ? view : 'section'} className="flex flex-col h-full min-h-0 bg-[var(--bg-primary)]">
            {(!priorityHome || onBack) && <div className="flex items-center gap-2.5 px-4 py-1.5 flex-shrink-0 [background:var(--bg-secondary)] [border-bottom:1px_solid_var(--border-default)]">
                <button type="button" data-testid="mobile-back" onClick={goBack} className={`${ICON_BUTTON} -ml-2.5 text-[var(--text-secondary)]`}
                    aria-label={atHome && !homeTab ? t('compliance.back_to_settings', 'Back to settings') : t('compliance.mob_back_home', 'Back to overview')}>
                    <ChevronLeft size={20} aria-hidden="true" />
                </button>
                <div className="w-7 h-7 rounded-lg grid place-items-center flex-shrink-0 [background:color-mix(in_srgb,var(--kind-compliance)_18%,transparent)] [color:var(--kind-compliance)]">
                    <Scale size={15} aria-hidden="true" />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="text-[15px] font-semibold leading-[18px] truncate text-[var(--text-primary)]">
                        {t('settings.compliance', 'Compliance')}
                    </div>
                    {subtitle && !priorityHome && (
                        <div data-testid="mobile-subtitle" className="text-[11px] truncate text-[var(--text-tertiary)]">{subtitle}</div>
                    )}
                </div>
                {!priorityHome && !pauseReason && <button type="button" data-testid="mobile-run-now" onClick={() => core.runNow?.()} disabled={!canRun || !!core.running}
                    className={`${ICON_BUTTON} -mr-2.5 [color:var(--text-secondary)]`}
                    aria-label={core.running ? t('compliance.running', 'Running...') : t('compliance.run_now', 'Run checks now')}>
                    <Play size={18} aria-hidden="true" className={core.running ? 'animate-pulse' : ''} />
                </button>}
            </div>}

            {homeTab ? (
                <HomeTabFrame tab={tab} title={t(homeTab.key, homeTab.en)} onBack={backToStatus} page={page} t={t} />
            ) : priorityHome ? (
                <MobilePriorityHome page={page} active={active} data={data} exportsEnabled={exportsEnabled} navigate={navigate} onTab={onTab} />
            ) : atHome ? (
                <>
                    <div className="px-4 pt-3 flex-shrink-0">
                        <SegmentedControl fullWidth size="sm" value={view} onChange={setView} options={segments}
                            ariaLabel={t('compliance.mob_views_aria', 'Compliance views')} />
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5">
                        {view === 'overview' && <MobileHomeOverview data={data} navigate={navigate} onTab={onTab} />}
                        {view === 'frameworks' && (
                            <MobileRailList groups={['frameworks']} counts={counts} frameworks={data?.frameworks} policy={data?.policy} active={active} onSelect={(id) => navigate?.(id)} />
                        )}
                        {view === 'registers' && (
                            <MobileRailList groups={['registers', 'admin']} counts={counts} frameworks={data?.frameworks} policy={data?.policy} active={active} onSelect={(id) => navigate?.(id)} showHeads />
                        )}
                    </div>
                </>
            ) : (
                <div className="@container/cmobile flex-1 min-h-0 flex flex-col" data-testid="mobile-section">
                    <ComplianceHeader section={sec} tab={tab} onTab={onTab} ctx={headerCtx} layout="phone" />
                    <div className="@container/cpage flex-1 min-h-0 overflow-y-auto">{page}</div>
                </div>
            )}
        </div>
    );
}

function MobilePriorityHome({ page, active = 'overview', data, exportsEnabled, navigate, onTab }:
    Pick<ComplianceMobileProps, 'page' | 'active' | 'data' | 'exportsEnabled' | 'navigate' | 'onTab'>) {
    const { t } = useTranslation();
    const [browse, setBrowse] = useState(false);
    return (
        <div className="@container/cpage flex-1 min-h-0 overflow-y-auto px-4 py-3.5">
            {page}
            <Button variant="ghost" size="sm" icon={Menu} className="mt-2 min-h-11" aria-haspopup="dialog"
                aria-expanded={browse} onClick={() => setBrowse(true)}>
                {t('compliance_layout.browse_sections', 'Browse sections')}
            </Button>
            <Dialog open={browse} title={t('compliance_layout.browse_sections', 'Browse sections')} onClose={() => setBrowse(false)}>
                <ComplianceRail active={active} counts={data?.counts} frameworks={data?.frameworks} policy={data?.policy} checks={data?.core?.checks ?? null}
                    exportsEnabled={exportsEnabled} onSelect={(id, item) => { setBrowse(false); navigate(id, item); }}
                    onOpenReports={() => { setBrowse(false); onTab?.('reports'); }} />
            </Dialog>
        </div>
    );
}

/** The Overview's Calendar or Reports tab on a phone: a 44px back row with the tab's name, then the page. */
interface HomeTabFrameProps {
    tab: string | null;
    title: string;
    onBack: React.MouseEventHandler<HTMLButtonElement>;
    page: React.ReactNode;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
}

function HomeTabFrame({ tab, title, onBack, page, t }: HomeTabFrameProps) {
    return (
        <div className="@container/cmobile flex-1 min-h-0 flex flex-col" data-testid="mobile-home-tab" data-tab={tab}>
            <div className="flex items-center gap-1 border-b border-[var(--border-default)] px-1.5 flex-shrink-0">
                <button type="button" data-testid="mobile-home-tab-back" onClick={onBack}
                    className="flex min-h-[44px] flex-shrink-0 items-center gap-1 rounded-lg px-2.5 text-left text-[13px] font-medium text-[var(--text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                    aria-label={t('compliance.mob_back_home', 'Back to overview')}>
                    <ChevronLeft size={16} aria-hidden="true" className="flex-shrink-0" />
                    <span aria-hidden="true">{t('compliance.mob_seg_overview', 'Overview')}</span>
                </button>
                <h2 className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--text-primary)]">{title}</h2>
            </div>
            <div className="@container/cpage flex-1 min-h-0 overflow-y-auto">{page}</div>
        </div>
    );
}
