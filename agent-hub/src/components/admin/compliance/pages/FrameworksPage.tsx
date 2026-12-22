import { CalendarClock } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { useComplianceControls } from '@/api/queries/complianceControls';
import { useTranslation } from '@/hooks/useTranslation';
import RegulatoryCalendar, { type CalendarItem } from '../shared/RegulatoryCalendar';
import { PAGE_FRAME } from './audits/auditForms';
import FrameworkCandidateCard, { OwnFrameworkCard } from './frameworks/FrameworkCandidateCard';
import type { CandidateFramework } from './frameworks/FrameworkCandidateCard';
import ComplianceControlsEditor from './overview/ComplianceControlsEditor';
import { logger } from '@/utils/logger';
import { cx, TEXT_SM } from '@/ui/cx';

/**
 * FrameworksPage — "frameworks as a growing set + regulatory calendar"
 * (artboard frame 1e, PLAN-FRONTEND C11).
 *
 * Coded against the hub's page props object:
 *   { section, navigate, onNavigate, focusId, isMobile, setHeaderActions,
 *     data: { core, counts, bump, frameworks, calendar } }
 * with `data.frameworks = { frameworks, active, candidates, custom, byId, isEnabled, busyId,
 * enable(id), disable(id), setRelevance(id, v, note), refresh }` and
 * `data.calendar = { milestones | null, failed }`.
 *
 * One view, no tabs: the optional frameworks in two groups — "Enabled" and
 * "Available" (with the own-framework door last) — and the regulatory
 * calendar as the right column. What used to be tabs here moved, and the old
 * links follow (sections.js legacyTabs): `?tab=calendar` → Overview ›
 * Calendar, `?tab=per_automation` → AI Act › Systems. The AI Act phasing is
 * the AI Act's own Timeline tab, so it is not repeated here.
 *
 * Route to the licence page for "View plan ↗": `admin/organisation/license`
 * (the Organisation tab's `license` section).
 */
export const LICENSE_PATH = 'admin/organisation/license';

/** Every non-core framework, enabled or not, locked or not — the design shows locked cards, it never hides them. */
/** A framework as the list endpoint sends it: the card's fields, plus the core flag this page splits on. */
export interface FrameworkListEntry extends CandidateFramework {
    core?: boolean;
}

export function candidateList(frameworks: FrameworkListEntry[] | null | undefined) {
    if (!Array.isArray(frameworks)) return null;
    return frameworks.filter(f => f && !f.core);
}

/** Pure: the non-core frameworks split into the two groups the page shows. `null` while unread. */
export function frameworkGroups(frameworks: FrameworkListEntry[] | null | undefined) {
    const list = candidateList(frameworks);
    if (!list) return null;
    return { enabled: list.filter(f => f.enabled === true), available: list.filter(f => f.enabled !== true) };
}

const GRID = 'grid gap-3 grid-cols-1 @[860px]/cpage:grid-cols-2';

/** A section heading inside the page: 16 px semibold (the page title is the header's). */
const HEADING = 'm-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]';

interface GroupHeadingProps {
    id: string;
    label: string;
    hint?: string;
}

function GroupHeading({ id, label, hint }: GroupHeadingProps) {
    return (
        <div className="flex flex-col gap-0.5">
            <h2 id={id} className={HEADING}>{label}</h2>
            {hint ? <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{hint}</span> : null}
        </div>
    );
}

/** What the page reads from the hub's `data.frameworks` (the framework list and its actions). */
interface FrameworksApi {
    frameworks?: FrameworkListEntry[] | null;
    custom?: readonly unknown[] | null;
    failed?: boolean;
    busyId?: string | null;
    enable?: (id: string) => Promise<unknown>;
    disable?: (id: string) => Promise<unknown>;
    setRelevance?: (id: string, value: string) => Promise<unknown>;
}

interface FrameworksPageData {
    policy?: ReturnType<typeof useComplianceControls>;
    bump?: () => void;
    core?: { refresh?: () => Promise<unknown>; overview?: { organization_name?: string | null; settings?: { org_name?: string | null } | null } | null };
    frameworks?: FrameworksApi;
    calendar?: { milestones?: CalendarItem[] | null; failed?: boolean };
}

interface FrameworksPageProps {
    navigate?: (sectionId: string, subId?: string) => void;
    onNavigate?: (path: string) => void;
    isMobile?: boolean;
    setHeaderActions?: (actions: Record<string, unknown>) => void;
    now?: number;
    data?: FrameworksPageData;
}

function useFrameworkManagement(policy: FrameworksPageData['policy']) {
    const [managing, setManaging] = useState<string | null>(null);
    const triggers = useRef(new Map<string, HTMLButtonElement>());
    const controls = policy?.failed ? null : policy?.controls;
    const allowed = new Set(controls?.frameworks.filter(row => row.locked === null).map(row => row.id));
    return {
        managing, controls, allowed,
        trigger(id: string) {
            if (!controls?.canManage || !allowed.has(id)) return {};
            return {
                onManage: () => setManaging(id),
                manageRef: (button: HTMLButtonElement | null) => {
                    if (button) triggers.current.set(id, button);
                    else triggers.current.delete(id);
                },
            };
        },
        close() {
            setManaging(null);
            if (managing) requestAnimationFrame(() => triggers.current.get(managing)?.focus());
        },
    };
}

export default function FrameworksPage(props: FrameworksPageProps) {
    const { navigate, onNavigate, isMobile = false, setHeaderActions, data = {}, now } = props;
    const { t } = useTranslation();
    const fw: FrameworksApi = data.frameworks || {};
    const cal: NonNullable<FrameworksPageData['calendar']> = data.calendar || {};
    const core: NonNullable<FrameworksPageData['core']> = useMemo(() => data.core || {}, [data.core]);
    const list = fw.frameworks ?? null;
    const groups = useMemo(() => frameworkGroups(list), [list]);
    const milestones = cal.milestones ?? null;
    const manage = useFrameworkManagement(data.policy);

    const openCustom = useCallback(() => navigate?.('custom'), [navigate]);
    useEffect(() => {
        setHeaderActions?.({ onAddFramework: openCustom });
        return () => setHeaderActions?.({});
    }, [setHeaderActions, openCustom]);

    const afterMutation = useCallback(async () => {
        data.bump?.();
        await core.refresh?.();
    }, [data, core]);

    const enable = async (id: string) => {
        try { await fw.enable?.(id); await afterMutation(); } catch (err) { logger.debug('the hook already toasted', err); }
    };
    const disable = async (id: string) => {
        try { await fw.disable?.(id); await afterMutation(); } catch (err) { logger.debug('toasted by the hook', err); }
    };
    const relevance = async (id: string, value: string) => {
        try { await fw.setRelevance?.(id, value); } catch (err) { logger.debug('toasted by the hook', err); }
    };
    const viewPlan = () => { if (typeof onNavigate === 'function') onNavigate(LICENSE_PATH); else navigate?.(LICENSE_PATH); };

    const card = (f: CandidateFramework) => (
        <FrameworkCandidateCard
            key={f.id}
            framework={f}
            now={now}
            busy={fw.busyId === f.id}
            canChangeChecks={!data.policy}
            onEnable={enable}
            onDisable={disable}
            onRelevance={!data.policy || manage.allowed.has(f.id) ? relevance : undefined}
            onViewPlan={viewPlan}
            {...manage.trigger(f.id)}
        />
    );

    const calendarCard = (
        <section
            className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] flex flex-col min-h-0 overflow-hidden self-start"
            data-testid="fw-calendar-card"
            aria-label={t('compliance.fw_calendar_title', 'Regulatory calendar')}
        >
            <div className="flex flex-col gap-0.5 px-4 py-3 border-b border-[var(--ui-border)]">
                <h2 className={cx(HEADING, 'flex items-center gap-2')}>
                    <CalendarClock size={16} className="text-[var(--ui-text-muted)]" aria-hidden="true" />
                    {t('compliance.fw_calendar_title', 'Regulatory calendar')}
                </h2>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.fw_calendar_hint', 'only frameworks that affect you')}</span>
            </div>
            <div className="px-4 pt-2 pb-3 min-h-0 overflow-y-auto">
                {cal.failed && milestones === null ? (
                    <div className={cx('py-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="fw-calendar-failed">
                        {t('compliance.fw_calendar_failed', 'The regulatory calendar could not be read.')}
                    </div>
                ) : milestones === null ? (
                    <div className={cx('py-2 text-[var(--ui-text-muted)] animate-pulse', TEXT_SM)} data-testid="fw-calendar-loading">
                        {t('common.loading', 'Loading...')}
                    </div>
                ) : (
                    <RegulatoryCalendar milestones={milestones} now={now} variant="full" testId="fw-calendar" />
                )}
            </div>
        </section>
    );

    let body: React.JSX.Element;
    if (fw.failed && groups === null) {
        body = (
            <div className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3 text-[var(--ui-text-muted)]" data-testid="fw-failed">
                {t('compliance.fw_read_failed', 'The framework list could not be read.')}
            </div>
        );
    } else if (groups === null) {
        body = (
            <div className={GRID} data-testid="fw-loading" aria-busy="true">
                {[0, 1, 2, 3].map(i => <div key={i} className="h-[148px] rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] animate-pulse" />)}
            </div>
        );
    } else {
        body = (
            <>
                {groups.enabled.length > 0 && (
                    <section className="flex flex-col gap-3" aria-labelledby="fw-group-enabled" data-testid="fw-group-enabled">
                        <GroupHeading id="fw-group-enabled" label={t('compliance.fw_group_enabled', 'Enabled')} />
                        <div className={GRID} data-testid="fw-grid-enabled">{groups.enabled.map(card)}</div>
                    </section>
                )}
                <section className="flex flex-col gap-3" aria-labelledby="fw-group-available" data-testid="fw-group-available">
                    <GroupHeading
                        id="fw-group-available"
                        label={t('compliance.fw_group_available', 'Available')}
                        hint={t('compliance.fw_candidates_hint', 'not enabled yet — enabling a framework adds checks, registers and calendar dates')}
                    />
                    <div className={GRID} data-testid="fw-grid">
                        {groups.available.map(card)}
                        <OwnFrameworkCard onOpen={openCustom} frameworks={fw.custom} />
                    </div>
                </section>
            </>
        );
    }

    return (
        <div className={`h-full min-h-0 overflow-y-auto ${PAGE_FRAME}`} data-testid="frameworks-page">
            <div className={`grid gap-6 ${isMobile ? 'grid-cols-1' : 'grid-cols-1 @[1100px]/cpage:grid-cols-[1fr_380px]'}`}>
                <div className="flex flex-col gap-8 min-w-0">{body}</div>
                {calendarCard}
            </div>
            <FrameworkManagementDialog manage={manage} policy={data.policy} overview={core.overview} />
        </div>
    );
}

function FrameworkManagementDialog({ manage, policy, overview }: {
    manage: ReturnType<typeof useFrameworkManagement>;
    policy: FrameworksPageData['policy'];
    overview: NonNullable<FrameworksPageData['core']>['overview'];
}) {
    const { controls, managing, close } = manage;
    if (!policy || !controls?.canManage || !managing) return null;
    return <ComplianceControlsEditor key={managing} frameworkId={managing} controls={controls}
        organisation={overview?.organization_name || overview?.settings?.org_name || controls.organizationId}
        save={policy.save} reload={policy.reload} onClose={close} />;
}
