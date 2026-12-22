import { useContext, useState, type ReactNode } from 'react';
import { ArrowUpRight, CalendarDays, ChevronDown, ChevronUp, Clock, FileDown, Play } from 'lucide-react';
import type { useComplianceControls } from '@/api/queries/complianceControls';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import Disclosure from '@/components/shared/Disclosure';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { toneOfScore } from '@/components/shared/statusTone';
import ScoreRing from '../../shared/ScoreRing';
import { ManagePolicyButton, PolicyActionRow, PolicyHeading, PolicyOverview, PolicyStatus } from '@/components/admin/privacyCompliance/PolicyControls';
import { complianceActionPath, resolveTarget } from '../../data/actions';
import { sectionForRegulation } from '../../sections';
import { checkPauseReason } from '../../data/checkAvailability';
import { formatDayTime, formatDay } from '../../shared/formatDates';
import type { ComplianceOverview } from '../../data/useComplianceCore';
import type { CheckRecord } from '../framework/checkSort';
import ComplianceControlsEditor, { frameworkName } from './ComplianceControlsEditor';
import DeadlinesCard, { KIND_LABEL } from './DeadlinesCard';
import { OverviewMenu } from '../../data/overviewMenu';
import { splitDeadlines, targetOf } from './deadlineRows';
import type { AttentionItem } from './AttentionList';
import type { DeadlineCardItem } from './DeadlinesCard';

const CHAT_CHECK = 'GDPR-Art35-project-ai-participation';
const TRANSFER_CHECK = 'GDPR-Art44-external-transfers';
const SECTIONS: Record<string, string> = { iso27001: 'iso' };

type Navigate = (section: string, id?: string, tab?: string) => void;

type Props = {
    policy: ReturnType<typeof useComplianceControls>;
    overview: ComplianceOverview | null;
    items: AttentionItem[] | null;
    total?: number | null;
    attentionFailed?: boolean;
    deadlines: DeadlineCardItem[] | null;
    deadlinesFailed?: boolean;
    checks: CheckRecord[];
    onMentionOnly?: (ids: readonly string[]) => Promise<void>;
    onRun?: () => unknown;
    running?: boolean;
    navigate: Navigate;
    onNavigate?: (path: string) => void;
    onTab?: (tab: string) => void;
    children?: ReactNode;
    exportsEnabled?: boolean;
};

function dated(value: string | null | undefined, locale?: string) {
    return value ? formatDayTime(value, locale) : null;
}

function reviewsOf(checks: CheckRecord[]) {
    return checks.flatMap(check => {
        if (check.check_id !== CHAT_CHECK || check.status !== 'fail' || check.finding_state?.active || !check.scope_id?.startsWith('project_chat:')) return [];
        const name = check.evidence?.subject_label;
        return typeof name === 'string' && name.trim() ? [{ id: check.scope_id, name }] : [];
    });
}

function organisationName(overview: ComplianceOverview | null, orgId: string) {
    return overview?.organization_name || overview?.settings?.org_name || orgId;
}

export default function PriorityOverview({
    policy, overview, items, total, attentionFailed, deadlines, deadlinesFailed, checks,
    navigate, onNavigate, onMentionOnly, onTab, onRun, running, children, exportsEnabled,
}: Props) {
    const [manage, setManage] = useState(false);
    const controls = policy.failed ? null : policy.controls;
    const canManage = controls?.canManage === true;
    const active = controls?.frameworks.some(row => row.active) === true;
    const { soon } = splitDeadlines(deadlines);
    return <>
        <PriorityToolbar policy={policy} overview={overview}
            onManage={canManage ? () => setManage(true) : undefined} />
        {children}
        <PolicyOverview scores={<CompactScores overview={overview} controls={controls} navigate={navigate} />} primary={<><PriorityItems overview={overview} items={items} total={total} checks={checks}
            attentionFailed={attentionFailed} soon={soon} paused={!!controls && !active} navigate={navigate} onNavigate={onNavigate}
            onMentionOnly={canManage && active ? onMentionOnly : undefined} />
            <OverviewActions active={active} onTab={onTab} onRun={onRun} running={running} exportsEnabled={exportsEnabled} />
        </>} summary={
            <CompactDeadlines items={deadlines} soon={soon} failed={deadlinesFailed} navigate={navigate} />
        } />
        {manage && controls && canManage && <ComplianceControlsEditor controls={controls} organisation={organisationName(overview, controls.organizationId)}
            save={policy.save} reload={policy.reload} onClose={() => setManage(false)} onOtherSettings={() => { setManage(false); navigate('settings'); }} />}

    </>;
}

function OverviewActions({ active, onTab, onRun, running, exportsEnabled }:
    Pick<Props, 'onTab' | 'onRun' | 'running' | 'exportsEnabled'> & { active: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="mt-3 flex flex-wrap gap-2">
            {active && onRun && <Button icon={Play} variant="secondary" size="sm" className="max-sm:min-h-11"
                onClick={onRun} disabled={running}>{running ? t('compliance.running', 'Running…') : t('compliance.run_now', 'Run checks now')}</Button>}
            <Button icon={CalendarDays} variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => onTab?.('calendar')}>{t('compliance.mob_calendar_entry', 'Regulatory calendar')}</Button>
            {exportsEnabled && <Button icon={FileDown} variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => onTab?.('reports')}>{t('compliance.mob_reports_entry', 'Reports and downloads')}</Button>}
        </div>
    );
}

function PriorityToolbar({ policy, overview, onManage }: {
    policy: Props['policy']; overview: Props['overview']; onManage?: () => void;
}) {
    const { t, resolvedLocale } = useTranslation();
    const at = dated(overview?.last_run_at || overview?.historical?.captured_at, resolvedLocale);
    const reason = checkPauseReason(policy, t);
    const menu = useContext(OverviewMenu);
    const label = reason || t('compliance.controls_on', 'Checks on');
    return <PolicyStatus enabled={!reason} label={label} detail={at ? (
        <span>{t('compliance.controls_last_assessment', 'Last assessment · {date}', { date: at })}</span>
    ) : null}>
        {menu}
        {onManage && <ManagePolicyButton onClick={onManage} />}
        {policy.failed && <Button variant="secondary" size="sm" onClick={() => void policy.reload()}>{t('privacy_compliance.policy_reload', 'Reload settings')}</Button>}
    </PolicyStatus>;
}

type PriorityItemsProps = Pick<Props, 'overview' | 'items' | 'total' | 'attentionFailed' | 'checks' | 'navigate' | 'onNavigate' | 'onMentionOnly'>
    & { soon: DeadlineCardItem[]; paused: boolean };

function PriorityItems({ overview, items, total, attentionFailed, checks, soon, paused, navigate, onNavigate, onMentionOnly }: PriorityItemsProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [related, setRelated] = useState<string[]>([]);
    const urgent = soon.find(item => (item.state === 'urgent' || item.state === 'overdue') && targetOf(item));
    const limit = urgent ? 2 : 3;
    const show = expanded ? items : items?.slice(0, limit);
    const remaining = total != null && items ? Math.max(0, total - items.length) : 0;

    const visit = (item: AttentionItem) => visitFinding(item, overview?.active_regulations, navigate, onNavigate);
    return <>
        <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 py-4 sm:px-5 sm:pt-5" aria-label={t('compliance.priority_title', 'Top priorities')}>
            <PolicyHeading title={t('compliance.priority_title', 'Top priorities')}>
                {!!total && <span className="rounded-full bg-[var(--ui-warning-soft)] px-2.5 py-1 text-[length:var(--ui-text-sm)] font-semibold text-[var(--warning-ink)]">
                    {t('compliance.priority_open', 'Open checks · {n}', { n: total })}
                </span>}
            </PolicyHeading>
            {urgent && <PriorityDeadline item={urgent} navigate={navigate} />}
            {show?.map(item => <PriorityFinding key={item.id} item={item} checks={checks} visit={visit}
                onRelated={setRelated} onMentionOnly={onMentionOnly} />)}
            {!urgent && !show?.length && <p className={`m-0 border-t border-[var(--ui-border)] pt-3 text-[var(--ui-text-muted)] ${TEXT_SM}`}>
                <PriorityEmpty failed={attentionFailed} complete={items !== null} paused={paused} assessed={!!overview?.last_run_at} />
            </p>}
            <MorePriorities items={items} limit={limit} remaining={remaining} expanded={expanded} toggle={() => setExpanded(!expanded)} />
        </section>
        <RetentionChecks ids={related} onClose={() => setRelated([])} navigate={navigate} />
    </>;
}

function PriorityDeadline({ item, navigate }: { item: DeadlineCardItem; navigate: Navigate }) {
    const { t, resolvedLocale } = useTranslation();
    const target = targetOf(item);
    const kind = KIND_LABEL[item.kind];
    const label = item.kind === 'attestation_expiry' ? t('compliance.priority_assessment', 'AI Act self-assessment')
        : kind ? t(kind.key, kind.en) : t('compliance.priority_review_deadline', 'Review deadline');
    const status = item.state === 'overdue' ? t('compliance.nc_overdue', 'Overdue') : t('compliance.priority_due_soon', 'Due soon');
    const detail = [item.title || item.ref, dated(item.due_at, resolvedLocale)].filter(Boolean).join(' · ');
    return <PolicyActionRow tone="warning" icon={Clock} title={`${label} · ${status}`}
        detail={detail} action={target && <Button variant="secondary" className="max-sm:min-h-11"
            onClick={() => navigate(target.section, target.id, target.tab)}>
            {t('compliance.priority_review_deadline', 'Review deadline')}</Button>} />;
}

function MorePriorities({ items, limit, remaining, expanded, toggle }: {
    items: AttentionItem[] | null; limit: number; remaining: number; expanded: boolean; toggle: () => void;
}) {
    const { t } = useTranslation();
    return <>
        {items && items.length > limit && <Button variant="ghost" icon={expanded ? ChevronUp : ChevronDown} size="sm" className="mt-1 max-sm:min-h-11"
            aria-expanded={expanded} onClick={toggle}>
            {expanded ? t('compliance.ovw_show_fewer', 'Show fewer') : t('compliance.ovw_show_all', 'Show all {n}', { n: items.length })}
        </Button>}
        {expanded && remaining > 0 && <p className={TEXT_SM}>
            {t('compliance.ovw_more_elsewhere', '{n} more on the framework pages', { n: remaining })}
        </p>}
    </>;
}

function visitFinding(item: AttentionItem, active: string[] | undefined, navigate: Navigate, onNavigate?: Props['onNavigate']) {
    if (item.action?.type === 'auto_fix') {
        const mapping = item.meta?.frameworks?.find(ref => ref?.regulation && active?.includes(ref.regulation));
        if (mapping?.regulation && item.code) {
            navigate(sectionForRegulation(mapping.regulation), item.code, 'checks');
            return;
        }
    }
    const path = complianceActionPath(item.action?.target || item.action);
    if (!path) return;
    const target = resolveTarget(path);
    if (target) navigate(target.section, target.id, target.tab);
    else onNavigate?.(path);
}

function RetentionChecks({ ids: related, onClose, navigate }: { ids: string[]; onClose: () => void; navigate: Navigate }) {
    const { t } = useTranslation();
    const visitCheck = (id: string) => navigate(id.startsWith('ISO27001-') ? 'iso' : 'gdpr', id, 'checks');
    return (
        <Dialog open={related.length > 0} title={t('compliance.priority_retention_title', 'The daily retention job is overdue')} onClose={onClose}>
            <p>{t('compliance.priority_retention_owner', 'Ask your platform operator to check the scheduled retention job.')}</p>
            <ul className="list-none p-0">{related.map(id => <li key={id}><Button variant="ghost" onClick={() => { onClose(); visitCheck(id); }}>
                {id.startsWith('ISO27001-') ? t('compliance.priority_retention_iso', 'ISO 27001 · Information deletion') : t('compliance.priority_retention_gdpr', 'GDPR · Storage limitation')}
            </Button></li>)}</ul>
        </Dialog>
    );
}

function PriorityEmpty({ failed, complete, paused, assessed }: { failed?: boolean; complete: boolean; paused: boolean; assessed: boolean }) {
    const { t } = useTranslation();
    if (failed) return t('compliance.ovw_unavailable', 'Could not read the attention list right now.');
    if (!complete) return t('compliance.ovw_attention_loading', 'Reading what needs attention…');
    if (paused) return t('compliance.priority_checks_paused', 'Checks are paused. Open requests and incidents still appear here.');
    if (!assessed) return t('compliance.priority_unmeasured', 'Awaiting an assessment');
    return t('compliance.priority_empty', 'No priorities were found in the latest assessment.');
}

type FindingProps = {
    item: AttentionItem;
    checks: CheckRecord[];
    visit: (item: AttentionItem) => void;
    onRelated: (ids: string[]) => void;
    onMentionOnly?: Props['onMentionOnly'];
};

function PriorityFinding({ item, checks, visit, onRelated, onMentionOnly }: FindingProps) {
    const { t } = useTranslation();
    const [review, setReview] = useState<ReturnType<typeof reviewsOf>>([]);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const related = item.meta?.related_check_ids || [];
    const candidates = item.code === CHAT_CHECK ? reviewsOf(checks) : [];
    const toggle = () => {
        if (related.length) onRelated(related);
        else if (candidates.length && onMentionOnly) { setFailed(false); setReview(candidates); }
        else visit(item);
    };
    const confirm = async () => {
        setBusy(true);
        setFailed(false);
        try {
            await onMentionOnly?.(review.map(row => row.id));
            setReview([]);
        } catch { setFailed(true); }
        finally { setBusy(false); }
    };

    const { title, detail, action } = findingCopy(item, related.length, onMentionOnly ? candidates.length : 0, t);
    return <>
        <PolicyActionRow icon={related.length ? Clock : undefined} tone={item.status === 'fail' && !related.length ? 'danger' : 'warning'} title={title} detail={detail}
            action={item.action && <Button variant="secondary" className="max-sm:min-h-11" onClick={toggle}>{action}</Button>} />
        <Dialog open={review.length > 0} title={t('compliance.priority_mentions_title', 'Change these chats to mentions only?')}
            onClose={() => { if (!busy) setReview([]); }}
            primary={{ label: t('compliance.priority_mentions_confirm', 'Switch to mentions only'), onClick: () => void confirm(), busy }}>
            <p>{t('compliance.priority_mentions_explain', 'AI will reply only when mentioned in these team chats.')}</p>
            <ul className="list-disc pl-5">{review.map(row => <li key={row.id}>{row.name}</li>)}</ul>
            {failed && <p role="alert">{t('compliance.priority_mentions_failed', 'Some chats could not be updated. Check the latest assessment before retrying.')}</p>}
        </Dialog>
    </>;
}

function findingCopy(item: AttentionItem, relatedCount: number, chatCount: number, t: ReturnType<typeof useTranslation>['t']) {
    const detail = item.meta?.detail;
    if (relatedCount) return {
        title: t('compliance.priority_retention_title', 'The daily retention job is overdue'), detail,
        action: t('compliance.priority_view_checks', 'View {n} checks', { n: relatedCount }),
    };
    if (item.code === CHAT_CHECK) return {
        title: t('compliance.priority_chat_title', 'Check AI replies in team chats'), detail,
        action: chatCount === 1 ? t('compliance.priority_review_one_chat', 'Review 1 chat')
            : chatCount ? t('compliance.priority_review_chats', 'Review {n} chats', { n: chatCount })
            : t('compliance.priority_review_check', 'Review check'),
    };
    if (item.code === TRANSFER_CHECK) return {
        title: t('compliance.priority_transfer_title', 'Review a transfer outside the EU'), detail,
        action: t('compliance.priority_review_transfer', 'Review transfer'),
    };
    return {
        title: item.titleKey ? t(item.titleKey, item.title || '') : item.title || item.code || '',
        detail, action: t('compliance.priority_review_check', 'Review check'),
    };
}

function CompactDeadlines({ items, soon, failed, navigate }: {
    items: DeadlineCardItem[] | null; soon: DeadlineCardItem[]; failed?: boolean; navigate: Navigate;
}) {
    const { t } = useTranslation();
    return <section className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4 sm:p-5">
        <PolicyHeading title={t('compliance.ovw_deadlines_title', 'Deadlines')} />
        {items === null ? <DeadlinesCard items={null} failed={!!failed} navigate={navigate} /> : <>
            {soon.length === 0 && <p className={`m-0 mt-1 text-[var(--ui-text-muted)] ${TEXT_SM}`}>
                {t('compliance.priority_no_deadlines', 'No open requests or incidents due in the next 30 days.')}
            </p>}
            {soon.length > 0 && <ul className="m-0 list-none p-0">
                {soon.slice(0, 3).map(item => (
                    <DeadlineEntry key={item.id} item={item} navigate={navigate} />
                ))}
            </ul>}
            {items.length > 0 && <Disclosure title={t('compliance.priority_all_deadlines', 'View all deadlines')} className="border-t border-[var(--ui-border)] pt-2 max-sm:[&>button]:min-h-11! [&_[data-disclosure-title]]:normal-case [&_[data-disclosure-title]]:tracking-normal">
                <DeadlinesCard items={items} failed={!!failed} navigate={navigate} />
            </Disclosure>}
        </>}
    </section>;
}

function DeadlineEntry({ item, navigate }: { item: DeadlineCardItem; navigate: Navigate }) {
    const { t, resolvedLocale } = useTranslation();
    const target = targetOf(item);
    const title = item.title || item.ref || t('compliance.priority_review_deadline', 'Review deadline');
    const overdue = item.state === 'overdue';
    const day = formatDay(item.due_at, resolvedLocale);
    const stamp = dated(item.due_at, resolvedLocale);
    const content = <>
        <span className={cx('flex min-h-12 w-14 shrink-0 flex-col items-center justify-center rounded-[var(--ui-radius-md)] px-1 py-1 text-center font-semibold tabular-nums',
            overdue ? 'bg-[var(--ui-danger-soft)] text-[var(--error-ink)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text)]', TEXT_SM)}>
            {day}
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className={cx('block font-semibold', TEXT_MD)}>{title}</span>
            <span className={cx('mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[var(--ui-text-muted)] tabular-nums', TEXT_SM)}>
                {overdue && <span className="font-medium text-[var(--error-ink)]">{t('compliance.nc_overdue', 'Overdue')}</span>}
                {stamp?.replace(day, '').trim()}
            </span>
        </span>
        {target && <ArrowUpRight size={16} aria-hidden="true" className="shrink-0 text-[var(--ui-text-muted)]" />}
    </>;
    const row = 'flex w-full items-center gap-3 rounded-[var(--ui-radius-md)] py-3 text-left';
    return <li className="border-t border-[var(--ui-border)]">
        {target ? <button type="button" className={cx(row, 'hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
            onClick={() => navigate(target.section, target.id, target.tab)}>{content}</button>
            : <div className={row}>{content}</div>}
    </li>;
}

function scoreOf(overview: ComplianceOverview | null, id: string, paused: boolean) {
    const current = paused ? null : overview?.frameworks_detail?.[id];
    const historical = current ? null : overview?.historical_frameworks?.[id];
    return { current, historical, score: current?.score ?? historical?.score };
}

function CompactScores({ overview, controls, navigate }: {
    overview: ComplianceOverview | null;
    controls: Props['policy']['controls'];
    navigate: Navigate;
}) {
    const { t, resolvedLocale } = useTranslation();
    const current = overview?.frameworks_detail || {};
    const history = overview?.historical_frameworks || {};
    const ids = controls ? controls.frameworks.filter(row => row.locked === null
        && (row.active || row.id in history || row.enabled)).map(row => row.id) : Object.keys(current);
    return <section aria-label={t('compliance.priority_framework_scores', 'Framework scores')}>
        <PolicyHeading title={t('compliance.priority_framework_scores', 'Framework scores')}>
            {overview?.last_run_at && <span className={`text-[var(--ui-text-muted)] ${TEXT_SM}`}>{formatDay(overview.last_run_at, resolvedLocale)}</span>}
        </PolicyHeading>
        {!ids.length && <p className={`m-0 text-[var(--ui-text-muted)] ${TEXT_SM}`}>{t('compliance.priority_no_scores', 'No framework scores available.')}</p>}
        {!!ids.length && <div className="flex flex-wrap gap-3">
            {ids.map(id => <FrameworkDial key={id} id={id} overview={overview}
                paused={controls?.frameworks.find(item => item.id === id)?.active === false} navigate={navigate} />)}
        </div>}
    </section>;
}

function FrameworkDial({ id, overview, paused, navigate }: {
    id: string; overview: Props['overview']; paused: boolean; navigate: Navigate;
}) {
    const { t, resolvedLocale } = useTranslation();
    const { current, historical, score } = scoreOf(overview, id, paused);
    const open = current?.fail == null || current.warn == null ? null : current.fail + current.warn;
    const tone = historical ? 'neutral' : toneOfScore(score, open || 0);
    const label = frameworkName(id, t);
    return <button type="button" className={cx(
        'group relative flex min-w-0 flex-[1_1_12rem] items-center gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] px-4 py-5 text-left hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-hover)] max-sm:py-3',
        FOCUS_RING,
    )} onClick={() => navigate(SECTIONS[id] || id, undefined, 'checks')}>
        <div className="order-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{label}</div>
            <span className="sr-only">{score == null ? '' : t('compliance.score_aria', '{score} of 100', { score })}</span>
            <div className={cx('mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {paused && <span className="block">{t('privacy_compliance.framework_paused_label', 'Framework paused')}</span>}
                {historical && <span className="block">{t('compliance.priority_historical', 'Historical · {date}', { date: formatDay(historical.captured_at, resolvedLocale) })}</span>}
                {score == null && !historical && !paused && t('compliance.priority_unmeasured', 'Awaiting an assessment')}
                {score != null && open != null && t('compliance.priority_issues', '{n} open', { n: open })}
            </div>
        </div>
        <div aria-hidden="true" className="order-1"><ScoreRing score={score} tone={tone} size={60} /></div>
        <ArrowUpRight size={14} className="absolute top-2 right-2 text-[var(--ui-text-muted)] group-hover:text-[var(--ui-text)]" aria-hidden="true" />
    </button>;
}
