import { licensedFramework } from '../data/checkAvailability';
import type { useComplianceControls } from '@/api/queries/complianceControls';
import type { ComplianceOverview } from '../data/useComplianceCore';
import PriorityOverview from './overview/PriorityOverview';
import type { HistoryRow } from '../shared/miniBarsMath';
import { useCallback, useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import Disclosure from '@/components/shared/Disclosure';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { sectionById, type Section } from '../sections';
import { splitByToday } from '../shared/calendarMath';
import RegulatoryCalendar from '../shared/RegulatoryCalendar';
import { OverviewSkeleton, CheckCardSkeleton } from '../shared/Skeleton';
import { PAGE_FRAME } from './audits/auditForms';
import FrameworkScoreCard from './overview/FrameworkScoreCard';
import OtherFrameworksCard from './overview/OtherFrameworksCard';
import AttentionList from './overview/AttentionList';
import DeadlinesCard from './overview/DeadlinesCard';
import UpcomingDatesCard from './overview/UpcomingDatesCard';
import ReportsTab from './overview/ReportsTab';
import SetupCard from './overview/SetupCard';
import type { AttentionItem } from './overview/AttentionList';
import type { DeadlineCardItem } from './overview/DeadlinesCard';
import type { CalendarItem } from '../shared/RegulatoryCalendar';
import type { OrgUser } from '../shared/UserPicker';
import type { SetupBody, SetupSettings } from '../setup/SetupSteps';
import type { CheckRecord } from './framework/checkSort';

/**
 * OverviewPage — Compliance › Overview (artboard 1a + 1g, PLAN-FRONTEND C6/C13).
 *
 * Receives the hub's ONE props object (see data/pages.jsx). Three tabs:
 *   status    three framework score cards, one row per other enabled
 *             framework, then the whole attention list (1fr) beside the
 *             clocks column (380px); the score formula behind a disclosure
 *   calendar  the full regulatory calendar; the AI Act phasing is one link
 *             away on AI Act › Timeline (a second copy of the same dates
 *             under the calendar was an unreadable smear)
 *   reports   every PDF/ZIP export, behind `exportsEnabled`
 *
 * Every link on this page that opens the calendar switches to this page's
 * own Calendar tab (`onTab`): the Overview is where it is read.
 *
 * NOT SET UP (`core.onboarded === false`) is ONE path: the inline SetupCard,
 * three placeholder framework cards and the note that the clocks already run.
 * No banner, no hero, no modal — a second entry point is how the old screen
 * ended up with two "start setup" buttons that disagreed.
 */

// The three core frameworks, in artboard order. `fw` is the framework id the
// server scores under (`frameworks_detail`, `verification_summary_by_framework`,
// MiniBars); `section` is where a click lands; `legacy` is the pre-frameworks
// overview key that still ships. `law` is the national/standard name printed
// after the in-force date — plain data, not a translatable sentence.
const FRAMEWORK_CARDS: ReadonlyArray<{ fw: string; section: string; legacy: 'gdpr' | 'aia' | 'iso'; law: string | null; unit: string }> = Object.freeze([
    Object.freeze({ fw: 'gdpr', section: 'gdpr', legacy: 'gdpr', law: 'UAVG', unit: 'checks' }),
    Object.freeze({ fw: 'aia', section: 'aia', legacy: 'aia', law: null, unit: 'checks' }),
    Object.freeze({ fw: 'iso27001', section: 'iso', legacy: 'iso', law: 'ISO/IEC 27001:2022 + Amd 1:2024', unit: 'controls' }),
]);

/** One framework's score as the overview summary carries it. */
interface FrameworkScore { score: number | null; total: number; pass: number; warn: number; fail?: number; na?: number }

/** One framework's verification split (automated, attested, hybrid). */
interface VerificationSummary { automated: { total: number; pass: number }; attestation: { total: number; pass: number }; hybrid: { total: number; pass: number } }

/** `core.overview`: the scores the cards read (`legacy` keys are the pre-frameworks ones). */
interface OverviewSummary extends ComplianceOverview {
    last_run_at?: string | null;
    frameworks_detail?: Partial<Record<string, FrameworkScore | null>> | null;
    verification_summary_by_framework?: Partial<Record<string, VerificationSummary | null>> | null;
    gdpr?: FrameworkScore | null;
    aia?: FrameworkScore | null;
    iso?: FrameworkScore | null;
}

interface OverviewCore {
    overview?: OverviewSummary | null;
    loading?: boolean;
    failed?: boolean;
    refresh?: () => Promise<void>;
    onboarded?: boolean | null;
    settings?: SetupSettings | null;
    autoDetect?: () => SetupSettings | null | undefined | Promise<SetupSettings | null | undefined>;
    finishSetup?: (body: SetupBody) => unknown;
    scoreHistory?: HistoryRow[];
    checks?: CheckRecord[] | null;
    autoFix?: (checkId: string | undefined) => void;
    autoFixingId?: string | null;
    confirmMentionOnly?: (ids: readonly string[]) => Promise<void>;
    runNow?: () => unknown;
    running?: boolean;
}

interface OverviewCounts {
    soa?: { approved: number; total: number; todo?: number } | null;
}

interface OverviewAttention {
    attention?: { total?: number | null } | null;
    items?: AttentionItem[] | null;
    failed?: boolean;
}

interface OverviewDeadlines {
    items?: DeadlineCardItem[] | null;
    emptyKinds?: string[] | null;
    failed?: boolean;
}

interface OverviewFrameworks {
    frameworks?: unknown;
    isEnabled?: (id: string) => boolean;
    byId?: (id: string) => { checks_count?: number | null; in_force_since?: string | null } | null;
}

interface OverviewCalendar {
    milestones?: CalendarItem[] | null;
    failed?: boolean;
}

interface OverviewPageArgs {
    section: Section;
    tab: string | null;
    onTab?: (tab: string) => void;
    navigate: (sectionId: string, subId?: string, tab?: string) => void;
    onNavigate?: (path: string) => void;
    exportsEnabled?: boolean | undefined;
    dl: (url: string) => string | null | undefined;
    api?: string | undefined;
    isMobile?: boolean | undefined;
    data?: {
        core?: OverviewCore;
        policy?: ReturnType<typeof useComplianceControls>;
        counts?: OverviewCounts | null;
        attention?: OverviewAttention;
        deadlines?: OverviewDeadlines;
        frameworks?: OverviewFrameworks;
        calendar?: OverviewCalendar;
        orgUsers?: OrgUser[] | null;
    };
    setHeaderActions?: (value: { setupStep: number; }) => void;
}

export default function OverviewPage({
    section, tab, onTab, navigate, onNavigate, exportsEnabled = true, dl, api = '/api/compliance',
    isMobile = false, data = {}, setHeaderActions,
}: OverviewPageArgs) {
    const { t } = useTranslation();
    const core: OverviewCore = data.core || {};
    const overview = core.overview || null;
    const counts = data.counts || null;
    const attention: OverviewAttention = data.attention || {};
    const deadlines: OverviewDeadlines = data.deadlines || {};
    const frameworks: OverviewFrameworks = data.frameworks || {};
    const calendar: OverviewCalendar = data.calendar || {};

    const milestones = calendar.milestones ?? null;
    const activeTab = tab || section?.tabs?.[0] || 'status';
    const setupNeeded = core.onboarded === false;

    const upcoming = useMemo(() => (Array.isArray(milestones) ? splitByToday(milestones).upcoming : []), [milestones]);
    const nextAia = useMemo(() => upcoming.find(m => m.framework_id === 'aia') || null, [upcoming]);

    // The calendar opens on this page's own tab: "Calendar ›" used to leave
    // the Overview for a second copy of the same dates on Frameworks.
    const openCalendar = useCallback(() => { onTab?.('calendar'); }, [onTab]);

    if (core.loading && !overview) {
        return (
            <div className={PAGE_FRAME} data-testid="overview-loading">
                <OverviewSkeleton />
                <CheckCardSkeleton count={3} />
            </div>
        );
    }

    // Both clocks work before setup, so they render on either path — stacked in
    // the 380px column next to the attention list, side by side without it.
    const clockCards = (
        <>
            <DeadlinesCard
                items={deadlines.items ?? null}
                emptyKinds={deadlines.emptyKinds || []}
                failed={!!deadlines.failed}
                navigate={navigate}
            />
            <UpcomingDatesCard
                milestones={milestones}
                failed={!!calendar.failed}
                onOpenCalendar={openCalendar}
            />
        </>
    );

    if (activeTab === 'reports') {
        return (
            <div className={PAGE_FRAME} data-testid="overview-page" data-tab="reports">
                <ReportsTab
                    api={api}
                    dl={dl}
                    exportsEnabled={exportsEnabled}
                    isoEnabled={canExportIso(data.policy, frameworks)}
                />
            </div>
        );
    }

    if (activeTab === 'calendar') {
        return (
            <div className={PAGE_FRAME} data-testid="overview-page" data-tab="calendar">
                <section
                    className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
                    data-testid="overview-calendar"
                    aria-label={t('compliance.ovw_calendar_title', 'Regulatory calendar')}
                >
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">
                        {t('compliance.ovw_calendar_title', 'Regulatory calendar')}
                    </h3>
                    <p className={cx('m-0 mb-3 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('compliance.ovw_calendar_hint', 'Only the frameworks that affect you — not legal advice.')}
                    </p>
                    {milestones === null ? (
                        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="overview-calendar-unavailable">
                            {calendar.failed
                                ? t('compliance.ovw_calendar_unavailable', 'Could not read the regulatory calendar right now.')
                                : t('compliance.ovw_calendar_loading', 'Reading the calendar…')}
                        </p>
                    ) : (
                        <RegulatoryCalendar variant="full" milestones={milestones} testId="overview-calendar-full" />
                    )}
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => navigate?.('aia', undefined, 'timeline')}
                        className="-mx-3 mt-2"
                        data-testid="overview-aia-phasing-link"
                    >
                        {t('compliance.ovw_aia_phasing_link', 'AI Act phasing → Timeline')}
                        <ChevronRight className="size-4" aria-hidden="true" />
                    </Button>
                </section>
            </div>
        );
    }

    if (data.policy) {
        return <div className={isMobile ? 'flex flex-col gap-3' : 'px-4 pb-6 md:px-8 flex flex-col gap-3 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]'} data-testid="overview-page" data-tab="status">
            <PriorityOverview policy={data.policy} overview={overview} items={attention.items ?? null} total={attention.attention?.total}
                attentionFailed={attention.failed} deadlines={deadlines.items ?? null} deadlinesFailed={deadlines.failed}
                checks={core.checks ?? []} onMentionOnly={core.confirmMentionOnly} navigate={navigate} onNavigate={onNavigate} onTab={onTab}
                exportsEnabled={exportsEnabled} onRun={core.runNow} running={core.running}>
                {core.failed && <div role="alert" className="flex flex-wrap items-center gap-2">
                    <span>{t('compliance.priority_assessment_failed', 'The latest assessment could not be loaded.')}</span>
                    {core.refresh && <Button variant="secondary" size="sm" onClick={() => void core.refresh?.()}>{t('compliance.hdr_refresh', 'Refresh')}</Button>}
                </div>}
                {setupNeeded && <SetupCard settings={core.settings} orgUsers={data.orgUsers ?? null} onAutoDetect={core.autoDetect}
                    onFinish={core.finishSetup} onStepChange={step => setHeaderActions?.({ setupStep: step })} />}
            </PriorityOverview>
        </div>;
    }

    return (
        <div className={PAGE_FRAME} data-testid="overview-page" data-tab="status" data-setup={setupNeeded ? 'true' : undefined}>
            {setupNeeded ? (
                <SetupCard
                    settings={core.settings}
                    orgUsers={data.orgUsers ?? null}
                    onAutoDetect={core.autoDetect}
                    onFinish={core.finishSetup}
                    onStepChange={(step) => setHeaderActions?.({ setupStep: step })}
                />
            ) : null}

            {/* Three across down to an 880px page: at 1180 the cards stacked on every
                1440px laptop (a 300px rail leaves ~1140) and pushed "Needs attention"
                below the fold. Below 880 two across, below 600 one. */}
            <OverviewPageSection isMobile={isMobile} frameworks={frameworks} t={t} setupNeeded={setupNeeded} overview={overview} counts={counts} core={core} nextAia={nextAia} navigate={navigate} />

            {!setupNeeded ? (
                <OtherFrameworksCard
                    counts={counts}
                    frameworks={frameworks}
                    overview={overview}
                    checks={core.checks ?? null}
                    navigate={navigate}
                />
            ) : null}

            {!setupNeeded ? (
                <Disclosure title={t('compliance.ovw_formula_toggle', 'How the score is calculated')} className="-my-1">
                    <p className={cx('m-0 -mt-1 max-w-[900px] text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="overview-formula">
                        {t('compliance.ovw_score_formula',
                            'Score = Σ(weight × status) / Σ weight × 100 — passing 1 · attention ½ · failing 0 · n/a does not count. Self-attested items are always listed separately, so a green number never promises more than the tooling has seen. The figures support your ISMS, internal auditor and certification body — they do not replace them.')}
                    </p>
                </Disclosure>
            ) : null}

            {setupNeeded ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="overview-clocks-note">
                    {t('compliance.setup_clocks_note', 'Deadlines and the regulatory calendar already work before setup: a request through /dsr starts its clock now too.')}
                </p>
            ) : null}

            {setupNeeded ? (
                <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-2 @max-[960px]/cpage:grid-cols-1'}`} data-testid="overview-clocks">
                    {clockCards}
                </div>
            ) : (
                // items-start: each column is as tall as its content, so a short
                // list leaves no stretched blank card beside the clocks.
                <div className={`grid items-start gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_380px] @max-[960px]/cpage:grid-cols-1'}`}>
                    <AttentionList
                        attention={attention.attention ?? null}
                        items={attention.items ?? null}
                        failed={!!attention.failed}
                        onAutoFix={core.autoFix}
                        autoFixingId={core.autoFixingId ?? null}
                        navigate={navigate}
                        onNavigate={onNavigate}
                    />
                    <div className="flex flex-col gap-4" data-testid="overview-clocks">{clockCards}</div>
                </div>
            )}
        </div>
    );
}

function canExportIso(policy: ReturnType<typeof useComplianceControls> | undefined, frameworks: OverviewFrameworks) {
    if (policy) return licensedFramework(policy, 'ISO27001');
    return frameworks.frameworks ? frameworks.isEnabled?.('iso27001') ?? null : null;
}

function OverviewPageSection({ isMobile, frameworks, t, setupNeeded, overview, counts, core, nextAia, navigate }: { isMobile: boolean; frameworks: OverviewFrameworks; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; setupNeeded: boolean; overview: OverviewSummary | null; counts: OverviewCounts | null; core: OverviewCore; nextAia: CalendarItem | null; navigate: (sectionId: string, subId?: string, tab?: string) => void; }) {
    return <div className={`grid gap-4 ${isMobile ? 'grid-cols-1' : 'grid-cols-3 @max-[880px]/cpage:grid-cols-2 @max-[600px]/cpage:grid-cols-1'}`} data-testid="overview-scores">
        {FRAMEWORK_CARDS.map(card => {
            const meta = sectionById(card.section);
            const fwRecord = frameworks.byId?.(card.fw) || null;
            const name = meta ? t(meta.labelKey, meta.labelFallback) : card.fw;
            if (setupNeeded) {
                return (
                    <FrameworkScoreCard
                        key={card.fw}
                        frameworkId={card.fw}
                        name={name}
                        icon={meta?.icon}
                        placeholder
                        placeholderNote={card.fw === 'iso27001'
                            ? t('compliance.setup_iso_note', 'ISMS evidence starts with the first run — every day counts towards Stage 2.')
                            : t('compliance.setup_score_after', 'Score after setup — {n} checks are ready', { n: fwRecord?.checks_count ?? '—' })}
                        testId={`fw-score-card-${card.fw}`} />
                );
            }
            const score = overview?.frameworks_detail?.[card.fw] ?? overview?.[card.legacy] ?? null;
            return (
                <FrameworkScoreCard
                    key={card.fw}
                    frameworkId={card.fw}
                    name={name}
                    icon={meta?.icon}
                    score={score?.score != null ? { ...score, score: score.score } : null}
                    verification={overview?.verification_summary_by_framework?.[card.fw] ?? null}
                    soa={card.fw === 'iso27001' ? (counts?.soa ?? null) : null}
                    history={core.scoreHistory || []}
                    inForceSince={fwRecord?.in_force_since ?? null}
                    law={card.law}
                    nextMilestone={card.fw === 'aia' && nextAia
                        ? { date: nextAia.date, label: nextAia.label ?? (nextAia.label_key ? t(nextAia.label_key, '') : '') }
                        : null}
                    unit={card.unit}
                    onOpen={() => navigate?.(card.section)}
                    testId={`fw-score-card-${card.fw}`} />
            );
        })}
    </div>;
}
