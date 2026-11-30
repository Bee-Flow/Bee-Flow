import { useState } from 'react';
import Button from '@/components/shared/Button';
import useTranslation from '@/hooks/useTranslation';
import {
    useProblemReports, useReportConversation, useSetReportStatus,
    type ProblemReport, type ReportStatus, type TimingFigure, type TimingSummary,
} from '@/api/queries/problemReports';

/**
 * Organisation › Reports: what members reported with "Report a problem", newest first, for the administrator to
 * triage (new, looking into it, solved; the member hears when it is solved). Above the list, how long the Privacy
 * Shield takes next to how long the AI's answers take, so "is it slow, and is it the privacy check?" has an answer.
 */
type Translate = ReturnType<typeof useTranslation>['t'];

const STATUSES: readonly ReportStatus[] = ['new', 'looking', 'solved'];

function statusLabel(t: Translate, s: ReportStatus): string {
    if (s === 'looking') return t('trust.status_looking', 'Looking into it');
    if (s === 'solved') return t('trust.status_solved', 'Solved');
    return t('trust.status_new', 'New');
}

const seconds = (ms: number | null) => (ms === null ? '–' : (ms / 1000).toFixed(1));

function TimingTile({ label, figure, t }: { label: string; figure: TimingFigure; t: Translate }) {
    return (
        <div className="rounded-lg border border-[var(--border-subtle)] p-3 min-w-0">
            <div className="text-xs text-[var(--text-secondary)]">{label}</div>
            <div className="text-lg font-semibold text-[var(--text-primary)]">
                {figure.count > 0 ? t('trust.timing_seconds', '{s} s', { s: seconds(figure.medianMs) }) : '–'}
            </div>
            <div className="text-[11px] text-[var(--text-tertiary)]">
                {figure.count > 0
                    ? t('trust.timing_detail', 'typical; 1 in 10 takes over {p90} s ({count} times)', { p90: seconds(figure.p90Ms), count: figure.count })
                    : t('trust.timing_none', 'Not measured yet')}
            </div>
        </div>
    );
}

function TimingSummaryRow({ timing, t }: { timing: TimingSummary; t: Translate }) {
    return (
        <section className="space-y-2" data-testid="privacy-timing">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                {t('trust.timing_title', 'Is it the privacy check or the AI? Last {days} days', { days: timing.days })}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <TimingTile t={t} figure={timing.message} label={t('trust.timing_message', 'Privacy check of a message')} />
                <TimingTile t={t} figure={timing.toolResults} label={t('trust.timing_tool_results', 'Privacy check of tool results')} />
                <TimingTile t={t} figure={timing.answer} label={t('trust.timing_answer', 'The AI writing its answer')} />
            </div>
        </section>
    );
}

function ConversationView({ orgId, id, t }: { orgId: string | null; id: string; t: Translate }) {
    const q = useReportConversation(orgId, id);
    if (q.isLoading) return <p className="text-xs text-[var(--text-tertiary)]">{t('common.loading', 'Loading…')}</p>;
    if (q.isError || !q.data) return <p className="text-xs text-[var(--text-tertiary)]">{t('trust.conversation_gone', 'The conversation is no longer kept.')}</p>;
    return (
        <ol className="mt-2 space-y-1.5 max-h-80 overflow-auto rounded-md bg-[var(--bg-secondary)] p-2" data-testid="report-conversation">
            {q.data.map((m, i) => (
                <li key={i} className="text-xs">
                    <span className="font-semibold text-[var(--text-secondary)]">
                        {m.role === 'user' ? t('trust.role_member', 'Member') : t('trust.role_ai', 'AI')}:
                    </span>{' '}
                    <span className="whitespace-pre-wrap text-[var(--text-primary)]">{m.content}</span>
                </li>
            ))}
        </ol>
    );
}

function ReportFacts({ report, t }: { report: ProblemReport; t: Translate }) {
    const c = report.context || {};
    const facts: string[] = [];
    if (c.screen) facts.push(t('trust.fact_screen', 'Page: {v}', { v: c.screen }));
    if (c.agentName) facts.push(t('trust.fact_agent', 'Agent: {v}', { v: c.agentName }));
    if (c.model) facts.push(t('trust.fact_model', 'Model: {v}', { v: c.model }));
    if (c.references && c.references.length > 0) facts.push(t('trust.fact_references', 'References: {v}', { v: c.references.join(', ') }));
    if (c.timings && c.timings.length > 0) facts.push(t('trust.fact_timings', 'Steps: {v}', { v: c.timings.map((x) => `${x.stage} ${seconds(x.ms)} s`).join(', ') }));
    if (c.appVersion) facts.push(t('trust.fact_version', 'Version: {v}', { v: c.appVersion }));
    if (facts.length === 0) return null;
    return <p className="text-[11px] text-[var(--text-tertiary)] break-words">{facts.join(' · ')}</p>;
}

function ReportRow({ report, orgId, t }: { report: ProblemReport; orgId: string | null; t: Translate }) {
    const [showConversation, setShowConversation] = useState(false);
    const setStatus = useSetReportStatus(orgId);
    return (
        <li className="rounded-lg border border-[var(--border-subtle)] p-3 space-y-1.5" data-testid="problem-report">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">{report.userName || t('trust.someone', 'A member')}</span>
                <span>{new Date(report.createdAt).toLocaleString()}</span>
                <select
                    value={report.status}
                    onChange={(e) => setStatus.mutate({ id: report.id, status: e.target.value as ReportStatus })}
                    aria-label={t('trust.status_label', 'Status')}
                    className="ml-auto text-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 py-1"
                    data-testid="problem-report-status"
                >
                    {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(t, s)}</option>)}
                </select>
            </div>
            <p className="text-sm text-[var(--text-primary)] whitespace-pre-wrap">
                {report.commentUnreadable ? t('trust.comment_unreadable', 'This description cannot be opened (its key is not available).') : report.comment}
            </p>
            <ReportFacts report={report} t={t} />
            {setStatus.isError && <p role="alert" className="text-xs text-[var(--error-ink)]">{t('trust.status_failed', 'The status was not saved. Try again.')}</p>}
            {report.hasSnapshot && (
                <Button variant="ghost" size="sm" onClick={() => setShowConversation((v) => !v)}>
                    {showConversation ? t('trust.hide_conversation', 'Hide the conversation') : t('trust.show_conversation', 'Show the conversation')}
                </Button>
            )}
            {showConversation && <ConversationView orgId={orgId} id={report.id} t={t} />}
        </li>
    );
}

export default function ProblemReportsPanel({ orgId }: { orgId: string | null }) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<ReportStatus | 'all'>('all');
    const q = useProblemReports(orgId, filter === 'all' ? undefined : filter);
    return (
        <div className="space-y-6">
            {q.data?.timing && <TimingSummaryRow timing={q.data.timing} t={t} />}
            <section className="space-y-3">
                <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('trust.reports_title', 'Reported problems')}</h3>
                    <select
                        value={filter}
                        onChange={(e) => setFilter(e.target.value as ReportStatus | 'all')}
                        aria-label={t('trust.filter_label', 'Show')}
                        className="ml-auto text-xs rounded-md border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 py-1"
                    >
                        <option value="all">{t('trust.filter_all', 'All')}</option>
                        {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(t, s)}</option>)}
                    </select>
                </div>
                {q.isLoading && <p className="text-sm text-[var(--text-tertiary)]">{t('common.loading', 'Loading…')}</p>}
                {q.isError && <p role="alert" className="text-sm text-[var(--error-ink)]">{t('trust.reports_failed', 'The reports could not be loaded. Try again in a moment.')}</p>}
                {q.data && q.data.reports.length === 0 && (
                    <p className="text-sm text-[var(--text-secondary)]" data-testid="problem-reports-empty">
                        {t('trust.reports_empty', 'Nothing reported. Members find "Report a problem" in their profile menu and under an answer that failed.')}
                    </p>
                )}
                {q.data && q.data.reports.length > 0 && (
                    <ul className="space-y-2">
                        {q.data.reports.map((r) => <ReportRow key={r.id} report={r} orgId={orgId} t={t} />)}
                    </ul>
                )}
            </section>
        </div>
    );
}
