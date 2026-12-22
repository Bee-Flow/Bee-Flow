/**
 * ComplianceHeader — the section header of every Compliance page, in the
 * member GUI's dialect: one 56 px row (the section's icon, its name as a 16 px
 * h2 under the dashboard frame's h1, the status pill, then the info chip, the
 * secondary and the ONE primary at the header size), and under it the
 * section's tabs (ui/Tabs) when it has any. The row is the same on every
 * section, so the title and the primary never move between them.
 *
 * What differs per section is a SPEC, not a component: `HEADER_SPECS[id]`
 * (or the framework default) answers `(ctx, t, base) → { pill, infoChip,
 * secondary, primary, tabCounts }`. The register specs live in
 * header/registerSpecs.tsx, the buttons and the info chip in
 * header/headerParts.tsx; this file keeps the overview, the frameworks list,
 * the framework default and the layout.
 *
 * Fit. The header sits beside the 300px rail, so it is narrower than the
 * window: the row is a `@container/objhead` (the name the shared
 * StudioSectionHeader uses, whose fold literals headerParts reads), and below
 * 1180px info chips and secondary labels fold to icons; the tabs scroll
 * sideways when they do not fit. The phone (`layout="phone"`) keeps the
 * shared StudioSectionHeader title bar with its tab menu, and the actions move
 * to a second, wrapping row under it, so the primary is always on screen.
 *
 * Pills use StatusPill (the soft tone as fill, its ink as text). Counts on
 * tabs go through `countFor` and render nothing while unknown. A download
 * renders only when `dl` returned a link: with exports off there is no dead
 * button.
 */
import { ArrowLeft, CircleCheck, FileDown, Play, Plus, RefreshCw, ListTodo, TriangleAlert, Timer, CalendarCheck, Calendar } from 'lucide-react';
import React from 'react';
import { countFor } from './data/useComplianceCounts';
import type { useCalendar, useFrameworks } from './data/aggregates';
import type useComplianceCore from './data/useComplianceCore';
import type { CalendarItem } from './shared/RegulatoryCalendar';
import { InfoChip, PrimaryButton, SecondaryButton } from './header/headerParts';
import { REGISTER_SPECS, type HeaderCtx, type HeaderSpec, type Translate } from './header/registerSpecs';
import { formatClock, railScore } from './railMeta';
import { tabLabelKey, frameworkOf, type Section } from './sections';
import StatusPill from './shared/StatusPill';
import { checkPauseReason, licensedSection } from './data/checkAvailability';
import { useTranslation } from '@/hooks/useTranslation';
import { openChecksFor } from './data/openChecks';
import { toneOfScore, headlineKeyOfScore, HEADLINE_FALLBACK } from '../../shared/statusTone';
import StudioSectionHeader from '../../shared/StudioSectionHeader';
import { ControlSizeContext } from '@/ui/controlSize';
import { IconButton } from '@/ui/IconButton';
import { Tabs } from '@/ui/Tabs';

/** The id prefix of the section tabs; ComplianceDesktop links the page to the chosen tab with it. */
export const SECTION_TABS_PREFIX = 'compliance-section';

type CoreHook = ReturnType<typeof useComplianceCore>;
type FrameworksHook = ReturnType<typeof useFrameworks>;
type CalendarHook = ReturnType<typeof useCalendar>;

/** The hub's header context: what the register specs read, plus the overview and framework data. */
export interface HubHeaderCtx extends HeaderCtx {
    section: Section;
    core?: Partial<Pick<CoreHook, 'overview' | 'checks' | 'onboarded' | 'running' | 'runNow'>> | null;
    frameworks?: Partial<Pick<FrameworksHook, 'byId' | 'active' | 'candidates' | 'catalogue'>> | null;
    calendar?: Partial<Pick<CalendarHook, 'milestones'>> | null;
    risks?: unknown;
}

;

/**
 * The date the legal register was last checked against the official texts —
 * never today's date. The chip used to read "As of <today>", which presented
 * a catalogue written weeks earlier as current. Without a review from the
 * server (an older server) it falls back to that old wording.
 */
export function legalStatusChip(review: { verified_on?: string | null; stale?: boolean } | null | undefined, t: Translate) {
    if (!review) {
        return <InfoChip icon={Calendar}>{t('compliance.hdr_fw_asof', 'As of {date} · not legal advice', { date: new Date().toISOString().slice(0, 10) })}</InfoChip>;
    }
    const hint = t('compliance.hdr_fw_checked_hint', 'The frameworks, dates and milestones here were checked against the official texts. Each framework lists its sources under Timeline. Not legal advice.');
    if (!review.verified_on) {
        return <InfoChip icon={TriangleAlert} tone="warning" title={hint}>{t('compliance.hdr_fw_review_unknown', 'Legal status not recorded · due for review')}</InfoChip>;
    }
    if (review.stale) {
        return <InfoChip icon={TriangleAlert} tone="warning" title={hint}>{t('compliance.hdr_fw_review_due', 'Legal status checked {date} · due for review', { date: review.verified_on })}</InfoChip>;
    }
    return <InfoChip icon={CalendarCheck} title={hint}>{t('compliance.hdr_fw_checked', 'Legal status checked {date} · not legal advice', { date: review.verified_on })}</InfoChip>;
}


/** The worst score over EVERY framework the counts report (DORA, NIS2, … too), or undefined. */
export function worstScore(counts: Record<string,unknown>|null|undefined) {
    const fws = countFor(counts, 'frameworks');
    if (!fws || typeof fws !== 'object') return undefined;
    const scores = Object.values(fws).map(f => f?.score).filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
    return scores.length ? Math.min(...scores) : undefined;
}

const upcomingCount = (calendar: { milestones?: CalendarItem[] | null } | null | undefined) => (calendar?.milestones || []).filter((m: CalendarItem) => m.date && new Date(m.date) > new Date()).length || undefined;

/**
 * Default spec for a framework section: score pill · in-force chip · run
 * again. No report download: the framework report is the org-wide
 * /report.pdf, which stays in the Overview header, Overview › Reports and the
 * rail's download button.
 */
function frameworkSpec(ctx: HubHeaderCtx, t: Translate) {
    const { section, counts, core, frameworks } = ctx;
    const fwId = section.id === 'iso' ? 'iso27001' : section.id;
    const score = railScore(counts, fwId) ?? (section.id === 'gdpr' ? core?.overview?.gdpr?.score : section.id === 'aia' ? core?.overview?.aia?.score : undefined);
    const since = frameworks?.byId?.(fwId)?.in_force_since;
    const regulation = frameworkOf(section.id);
    const open = openChecksFor(core?.checks, regulation);
    const headline = headlineKeyOfScore(score, open);
    return {
        pill: score === undefined ? null : (
            <StatusPill tone={toneOfScore(score, open)} testId="header-pill">{score} · {t(headline, HEADLINE_FALLBACK[headline])}</StatusPill>
        ),
        infoChip: since ? <InfoChip icon={CalendarCheck}>{t('compliance.hdr_in_force_since', 'In force since {date}', { date: since })}</InfoChip> : null,
        secondary: null,
        primary: core ? <PrimaryButton onClick={core.runNow} disabled={core.running} icon={RefreshCw}>{t('compliance.hdr_run_again', 'Run again')}</PrimaryButton> : null,
        tabCounts: { checks: (core?.checks || []).filter(c => c.regulation === regulation || c.frameworks?.some((f) => f?.regulation === regulation)).length || undefined,
            evidence: countFor(counts, `evidence.by_framework.${fwId}`) },
    };
}

/** "15 open", toned by the worst framework, with a check only when all is green. */
function overviewPill(ctx: HubHeaderCtx, t: Translate) {
    const { counts, core } = ctx;
    if (core?.onboarded === false) {
        const step = countFor(counts, 'setup_step');
        return <StatusPill tone="neutral" icon={ListTodo} testId="header-pill">{t('compliance.setup_pill', 'Setup · step {step} of {total}', { step: typeof step === 'number' ? step : 1, total: 4 })}</StatusPill>;
    }
    const attention = countFor(counts, 'attention_open');
    if (typeof attention !== 'number') return null;
    const worst = worstScore(counts);
    const tone = worst === undefined ? 'neutral' : toneOfScore(worst, attention);
    const icon = tone === 'success' ? CircleCheck : tone === 'neutral' ? undefined : TriangleAlert;
    return <StatusPill tone={tone} icon={icon} testId="header-pill">{t('compliance.hdr_open_count', '{n} open', { n: attention })}</StatusPill>;
}

/** "Last run 09:12 · every 6 h"; folded, only the time stays next to the icon. */
function lastRunChip(ctx: HubHeaderCtx, t: Translate) {
    const lastAt = countFor(ctx.counts, 'last_run.at') || ctx.core?.overview?.last_run_at;
    const time = formatClock(lastAt, ctx.locale);
    if (!time) return null;
    const every = countFor(ctx.counts, 'last_run.interval_hours');
    return (
        <InfoChip icon={Timer} short={time}>{every
            ? t('compliance.hdr_last_run_every', 'Last run {time} · every {hours} h', { time, hours: every })
            : t('compliance.hdr_last_run', 'Last run {time}', { time })}</InfoChip>
    );
}

type HubSpecFn = (ctx: HubHeaderCtx, t: Translate, base: HeaderSpec) => HeaderSpec;

export const HEADER_SPECS: Record<string, HubSpecFn> = {
    ...REGISTER_SPECS,
    overview(ctx: HubHeaderCtx, t: Translate): HeaderSpec {
        const { core, dl, api } = ctx;
        const onboarded = core?.onboarded;
        const report = onboarded !== false && api ? dl?.(`${api}/report.pdf`) : null;
        return {
            pill: overviewPill(ctx, t),
            infoChip: lastRunChip(ctx, t),
            secondary: report ? <SecondaryButton href={report} download icon={FileDown}>{t('compliance.hdr_report_pdf', 'Report (PDF)')}</SecondaryButton> : null,
            primary: core ? (
                <PrimaryButton onClick={core.runNow} disabled={core.running || onboarded === false} icon={Play}
                    title={onboarded === false ? t('compliance.hdr_run_after_setup', 'Available after setup') : undefined}>
                    {core.running ? t('compliance.running', 'Running…') : t('compliance.hdr_run_now', 'Run now')}
                </PrimaryButton>
            ) : null,
            tabCounts: { calendar: upcomingCount(ctx.calendar) },
        };
    },
    frameworks(ctx: HubHeaderCtx, t: Translate): HeaderSpec {
        const { counts, frameworks } = ctx;
        const active = countFor(counts, 'frameworks_summary.active') ?? frameworks?.active?.length;
        const cand = countFor(counts, 'frameworks_summary.candidates') ?? frameworks?.candidates?.length;
        const recent = countFor(counts, 'frameworks_summary.recently_in_force');
        return {
            pill: typeof active === 'number' && typeof cand === 'number'
                ? <StatusPill tone="neutral" testId="header-pill">{t('compliance.hdr_fw_summary', '{active} active · {candidates} candidates', { active, candidates: cand })}{typeof recent === 'number' && recent > 0 ? ` · ${t('compliance.hdr_fw_recent', '{n} just in force', { n: recent })}` : ''}</StatusPill>
                : null,
            infoChip: legalStatusChip(frameworks?.catalogue, t),
            secondary: null,
            primary: ctx.onAddFramework ? <PrimaryButton onClick={ctx.onAddFramework} icon={Plus}>{t('compliance.hdr_fw_add', 'Add framework')}</PrimaryButton> : null,
            tabCounts: { calendar: upcomingCount(ctx.calendar) },
        };
    },
};

const EMPTY_SPEC: HeaderSpec = Object.freeze({ pill: null, infoChip: null, secondary: null, primary: null, tabCounts: {} });

/** Resolve the spec for a section: its own entry (given the framework default as `base`), else that default. */
export function headerSpec(ctx: HubHeaderCtx, t: Translate): HeaderSpec {
    const id = ctx.section?.id;
    const regulation = frameworkOf(id);
    if (!regulation && !licensedSection(ctx.policy, id)) return EMPTY_SPEC;
    const base = regulation ? frameworkSpec(ctx, t) : EMPTY_SPEC;
    const spec = HEADER_SPECS[id] ? HEADER_SPECS[id](ctx, t, base) : base;
    if (!regulation && id !== 'overview') return spec;
    const reason = checkPauseReason(ctx.policy, t, regulation);
    if (!reason) return spec;
    return {
        ...spec, primary: null, infoChip: null,
        pill: <StatusPill tone="neutral" testId="header-pill">{reason}</StatusPill>,
    };
}

interface ComplianceHeaderProps {
    section: Section;
    tab: string | null;
    onTab?: (next: string) => void;
    onBack?: React.MouseEventHandler<HTMLButtonElement> | (() => void);
    backLabel?: string | undefined;
    ctx?: Partial<HubHeaderCtx>;
    extraTabs?: Array<{ id: string; label: string; count?: number }> | null;
    layout?: string;
    testId?: string;
}

export default function ComplianceHeader({ section, tab, onTab, onBack, backLabel, ctx = {}, extraTabs = null, layout = 'desktop', testId = 'compliance-header' }: ComplianceHeaderProps) {
    const { t, resolvedLocale } = useTranslation();
    const spec = headerSpec({ locale: resolvedLocale, ...ctx, section }, t);
    const tabs = (section.tabs || []).map((id) => {
        const count = spec.tabCounts?.[id];
        return { id, label: t(tabLabelKey(section.id, id), id), count: typeof count === 'number' ? count : undefined };
    });
    const bar = {
        kind: 'compliance',
        icon: section.icon,
        title: t(section.labelKey, section.labelFallback),
        // The admin dashboard frame draws the page heading (h1); a section is a level below it.
        titleAs: 'h2' as const,
        tabs: tabs.length ? [...tabs, ...(extraTabs || [])] : false,
        activeTab: tab,
        onTab,
        tabsFold: 'compact',
        onBack,
        backLabel,
    };
    if (layout === 'phone') {
        // Row 1 the title bar and the tab menu; row 2 everything else, wrapping.
        const actions = [spec.pill, spec.infoChip, spec.secondary, spec.primary].filter(Boolean);
        return (
            <div className="flex-shrink-0" data-testid={testId} data-layout="phone">
                <StudioSectionHeader {...bar} testId={`${testId}-bar`} />
                {actions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[var(--border-default)] bg-[var(--bg-secondary)]" data-testid={`${testId}-actions`}>
                        {spec.pill}{spec.infoChip}{spec.secondary}{spec.primary}
                    </div>
                )}
            </div>
        );
    }
    return (
        <DesktopHeader title={bar.title} icon={section.icon} spec={spec} tabs={[...tabs, ...(extraTabs || [])]} tab={tab} onTab={onTab}
            onBack={onBack} backLabel={backLabel} tabsLabel={t('studio.header.tabs', 'Sections')} testId={testId} />
    );
}

interface DesktopHeaderProps {
    title: string;
    icon?: Section['icon'];
    spec: HeaderSpec;
    tabs: Array<{ id: string; label: string; count?: number }>;
    tab: string | null;
    onTab?: (next: string) => void;
    onBack?: ComplianceHeaderProps['onBack'];
    backLabel?: string;
    tabsLabel: string;
    testId: string;
}

/** The desktop header: one 56 px row, then the section's tabs when it has any. */
function DesktopHeader({ title, icon: Icon, spec, tabs, tab, onTab, onBack, backLabel, tabsLabel, testId }: DesktopHeaderProps) {
    return (
        <div className="@container/chead shrink-0 border-b border-[var(--ui-border)]" data-testid={testId}>
            <div className="@container/objhead flex h-14 min-w-0 flex-nowrap items-center gap-3 px-4 @[1100px]/chead:px-6" data-testid={`${testId}-row`}>
                {onBack && <IconButton icon={ArrowLeft} label={backLabel || title} size="sm" onClick={() => (onBack as () => void)()} data-testid={`${testId}-back`} />}
                {Icon && <Icon className="size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />}
                <h2 className="m-0 max-w-[16rem] shrink-0 truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]"
                    title={title} data-testid={`${testId}-title`}>{title}</h2>
                {spec.pill && <span className="flex min-w-0 shrink overflow-hidden" data-testid={`${testId}-status`}>{spec.pill}</span>}
                <div className="min-w-0 flex-1" aria-hidden="true" />
                <ControlSizeContext.Provider value="sm">
                    <div className="flex shrink-0 items-center gap-2" data-testid={`${testId}-actions`}>
                        {spec.infoChip}{spec.secondary}{spec.primary}
                    </div>
                </ControlSizeContext.Provider>
            </div>
            {tabs.length > 0 && (
                <div className="-mt-1 px-4 pb-2 @[1100px]/chead:px-6" data-testid={`${testId}-tabs`}>
                    <Tabs items={tabs} value={tab || tabs[0].id} onChange={(next: string) => onTab?.(next)} label={tabsLabel} idPrefix={SECTION_TABS_PREFIX} />
                </div>
            )}
        </div>
    );
}
