import { Dialog } from '@/ui/Dialog';
import { ArrowRight, ArrowUpRight, FileJson, Fingerprint, History, Info, RefreshCw, ScanSearch, Wrench, type LucideIcon } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import AffectedProjects from './AffectedProjects';
import AutoFixConfirm from './AutoFixConfirm';
import { remediationLabel, type Remediation, type RowCheck } from './CheckRow';
import { autoFixCount, isOpen, ofSubject, resolveRemediation, shortHash, toMs } from './checkSort';
import FindingDecision from './FindingDecision';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import { TableRow } from '@/components/shared/DataTable';
import { TONES, toneOfCheckStatus } from '@/components/shared/statusTone';
import { API } from '@/api/complianceApi';
import type { DecideFinding } from './FindingDecision';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/**
 * CheckExpansion — the open row under a check (artboard 1b), in two columns:
 *   What we found · Why this matters · How to fix · Your decision | History & evidence
 * stacked into one column when the table card is narrower than 760px.
 *
 * "What we found" is the check's own finding sentence in full (the row can
 * only show one truncated line of it). The fix block keeps the full-label
 * primary; Auto-fix opens the inline confirm first and only "Apply fix"
 * calls `onAutoFix`. "Re-run this check" sits in the History header, for
 * every status, because the history is where its result shows up.
 *
 * The history column is lazy: the audit trail (`GET /checks/:id/history?scope_id=`
 * + `GET /evidence/:id`, through core.loadTrail) is fetched the first time
 * the row opens, and only then, for THIS row's subject. Rows from other
 * subjects are also filtered out here, for a server that ignores scope_id.
 * A failed read is its own line — the column never pretends an empty history.
 */

const STATUS_LABEL: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    pass: ['compliance.status_pass', 'Passing'],
    warn: ['compliance.status_warn', 'Needs attention'],
    fail: ['compliance.status_fail', 'Failing'],
    not_applicable: ['compliance.status_na', 'Not applicable'],
    pending: ['compliance.status_pending', 'Not yet run'],
});

const MONO = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' };

/** The registry's own fields on a check, beyond what the row draws. */
type ExpansionCheck = RowCheck & {
    remediation_steps?: Array<string | { key?: string; text?: string } | null> | null;
    remediationKey?: string | null;
    descriptionKey?: string | null;
    weight?: number | string | null;
    evidence?: { missing_disclosure?: Array<{ id?: string; name?: string }> } | null;
};

/** One audit-trail row, as the server sends it. */
type HistoryRow = {
    id?: string | number;
    status: string;
    run_at?: string | number | Date | null;
    run_type?: string | null;
    details?: string | null;
};

type EvidenceRow = {
    hash?: string | null;
    payload_hash?: string | null;
    chain_intact?: boolean | null;
};

interface TrailResult {
    history?: Array<Record<string, unknown>> | null;
    evidence?: Array<Record<string, unknown>> | null;
    chain?: { intact?: boolean | null } | null;
}

interface TrailState {
    history: HistoryRow[];
    evidence: EvidenceRow[];
    chain: { intact?: boolean | null } | null;
}

/** `check.remediation_steps[]` when the registry sends them, else the one translated remediation. */
export function remediationSteps(check: ExpansionCheck, t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string) {
    if (Array.isArray(check?.remediation_steps) && check.remediation_steps.length > 0) {
        return check.remediation_steps
            .map((s) => (typeof s === 'string' ? s : s && (s.key ? t(s.key, s.text || '') : s.text)))
            .filter(Boolean);
    }
    const one = check?.remediationKey ? t(check.remediationKey, '') : '';
    return one ? [one] : [];
}

function formatWhen(value: string | number | Date | null | undefined, locale: string) {
    const ms = toMs(value);
    if (ms === null) return '—';
    try {
        return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
    } catch {
        return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    }
}

interface ColumnHeadProps {
    Icon: LucideIcon;
    children?: React.ReactNode;
}

function ColumnHead({ Icon, children }: ColumnHeadProps) {
    return (
        <div className={cx('flex items-center gap-1.5 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
            <Icon size={14} aria-hidden="true" />
            <span>{children}</span>
        </div>
    );
}

interface CheckExpansionProps {
    regulation: string;
    exportsEnabled?: boolean;
    onOpenLink: (rem: Remediation | null, check: RowCheck) => void;
    canOpenLink?: (rem: { kind: string }) => boolean;
    autoFixing?: boolean;
    rerunning?: boolean;
    onDecide?: DecideFinding;
    testId?: string;
    check: ExpansionCheck;
    dl?: (url: string) => string | null;
    loadTrail?: (checkId: string, scopeId: string | null) => Promise<TrailResult | null | undefined> | TrailResult | null | undefined;
    onAutoFix?: (checkId: string, subjectId?: string) => void;
    onRerun?: (checkId: string) => void;
}

function fixOptions(check: ExpansionCheck, open: boolean, onAutoFix: CheckExpansionProps['onAutoFix']) {
    const mentionFix = check.autoFixId === 'project_ai_mode_mention';
    const mentionSubject = mentionFix && check.status === 'fail' && typeof check.evidence?.subject_label === 'string'
        ? check.scope_id ?? undefined : undefined;
    const canAutoFix = open && !!check.autoFixId && typeof onAutoFix === 'function'
        && (!mentionFix || !!mentionSubject?.startsWith('project_chat:'));
    return { mentionFix, mentionSubject, canAutoFix };
}

export default function CheckExpansion({
    check,
    regulation,
    exportsEnabled = true,
    dl = (url) => url,
    loadTrail,
    onOpenLink,
    canOpenLink = () => true,
    onAutoFix,
    autoFixing = false,
    onRerun,
    rerunning = false,
    onDecide,
    testId = 'check-expansion',
}: CheckExpansionProps) {
    const { t, locale } = useTranslation();
    const tone = toneOfCheckStatus(check.status);
    const open = isOpen(check.status);
    const scopeId = check.scope_id || null;
    const [trail, setTrail] = useState<TrailState | null>(null);       // { history, evidence } once loaded
    const [trailState, setTrailState] = useState(typeof loadTrail === 'function' ? 'loading' : 'idle');
    const [confirmFix, setConfirmFix] = useState(false);
    // Focus goes back to Auto-fix when the confirm is cancelled (the button
    // is disabled while the confirm is open, so focus would fall to <body>).
    const autoFixRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (typeof loadTrail !== 'function') return undefined;
        let alive = true;
        setTrailState('loading');
        let pending;
        try { pending = Promise.resolve(loadTrail(check.check_id, scopeId)); } catch (e) { pending = Promise.reject(e); }
        pending
            .then((r) => {
                if (!alive) return;
                const history = ofSubject(r?.history, scopeId, 'scope_id') as HistoryRow[];
                const evidence = ofSubject(r?.evidence, scopeId, 'subject_id') as EvidenceRow[];
                setTrail({ history, evidence, chain: r?.chain ?? null });
                setTrailState('ready');
            })
            .catch(() => { if (alive) setTrailState('failed'); });
        return () => { alive = false; };
    }, [check.check_id, scopeId, loadTrail]);

    const found = typeof check.details === 'string' ? check.details.trim() : '';
    const description = check.descriptionKey ? t(check.descriptionKey, '') : '';
    const steps = remediationSteps(check, t);
    const rem = open ? resolveRemediation(check.remediationLink) : null;
    const remLabel = rem && canOpenLink(rem) && typeof onOpenLink === 'function' ? remediationLabel(rem, t) : null;
    const { mentionFix, mentionSubject, canAutoFix } = fixOptions(check, open, onAutoFix);
    const fixCount = canAutoFix ? autoFixCount(check) : null;
    const sevLabel = check.severity ? t(`compliance.sev_${check.severity}`, check.severity) : '';
    const weight = Number.isFinite(Number(check.weight)) && check.weight !== null && check.weight !== undefined ? Number(check.weight) : null;

    const history = (trail?.history || []).slice(0, 15);
    const latest = (trail?.evidence || []).find((e) => e && (e.hash || e.payload_hash));
    const hash = latest ? shortHash(latest.hash || latest.payload_hash) : null;
    const chainIntact = trail?.chain?.intact ?? (latest ? (latest.chain_intact ?? true) : null);
    const evidenceUrl = exportsEnabled ? dl(`${API}/evidence/${encodeURIComponent(check.check_id)}`) : null;
    const rerunLabel = t('compliance.rerun_check', 'Re-run this check');

    return (
        <TableRow accent={tone} expanded columns={[{ id: 'expansion', width: '1fr' }]} testId={testId} className="items-start">
            <div className={`grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @max-[760px]/ctable:grid-cols-1 gap-6 pl-7 pr-1 py-2 text-[var(--ui-text-muted)] ${TEXT_MD}`}>
                <div className="flex flex-col gap-4 min-w-0">
                    {/* What we found: the finding sentence, whole */}
                    {found ? (
                        <section className="flex flex-col gap-2 min-w-0" data-testid={`${testId}-found`}>
                            <ColumnHead Icon={ScanSearch}>{t('compliance.tbl_what_found', 'What we found')}</ColumnHead>
                            <p className="m-0 text-[var(--ui-text)] whitespace-pre-line break-words">{found}</p>
                        </section>
                    ) : null}

                    {/* Why it matters */}
                    <section className="flex flex-col gap-2 min-w-0" data-testid={`${testId}-why`}>
                        <ColumnHead Icon={Info}>{t('compliance.why_matters', 'Why this matters')}</ColumnHead>
                        {description ? <p className="m-0">{description}</p> : <p className="m-0 text-[var(--text-tertiary)]">—</p>}
                        {weight !== null && sevLabel && (
                            <p className={cx('m-0 text-[var(--ui-text-subtle)]', TEXT_SM)} data-testid={`${testId}-weight`}>
                                {t('compliance.tbl_weight_line', 'Severity {severity} · weight {weight}', { severity: sevLabel, weight })}
                            </p>
                        )}
                    </section>

                    {/* How to fix, then the decision */}
                    <section className="flex flex-col gap-2 min-w-0" data-testid={`${testId}-fix`}>
                        <ColumnHead Icon={Wrench}>{t('compliance.how_to_fix', 'How to fix')}</ColumnHead>
                        {steps.length > 0 ? (
                            <ol className="m-0 pl-4 flex flex-col gap-1 list-decimal">
                                {steps.map((s, i) => <li key={i}>{s}</li>)}
                            </ol>
                        ) : (
                            <p className="m-0 text-[var(--text-tertiary)]">{open ? t('compliance.tbl_no_steps', 'No remediation steps recorded for this check.') : t('compliance.tbl_nothing_to_fix', 'Nothing to fix — this check passes.')}</p>
                        )}
                        {remLabel || canAutoFix ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                {remLabel && (
                                    <Button variant="primary" size="sm" onClick={() => onOpenLink(rem, check)} data-testid={`${testId}-primary`} className="gap-1.5">
                                        {remLabel.text} {rem?.kind === 'section' ? <ArrowRight aria-hidden="true" className="size-4" /> : <ArrowUpRight aria-hidden="true" className="size-4" />}
                                    </Button>
                                )}
                                {canAutoFix && (
                                    <Button variant={remLabel ? 'secondary' : 'primary'} size="sm" ref={autoFixRef} onClick={() => setConfirmFix(true)} disabled={autoFixing || confirmFix} data-testid={`${testId}-autofix`}
                                        aria-expanded={confirmFix} className="gap-1.5">
                                        <Wrench aria-hidden="true" className={cx('size-4', autoFixing && 'animate-spin')} />
                                        {autoFixing ? t('compliance.auto_fixing', 'Applying fix...') : mentionFix
                                            ? t('compliance.priority_review_one_chat', 'Review 1 chat')
                                            : t('compliance.tbl_act_auto_fix', 'Auto-fix')}
                                        {!autoFixing && fixCount != null && <span className="opacity-70 tabular-nums" data-testid={`${testId}-autofix-count`}>· {fixCount}</span>}
                                    </Button>
                                )}
                            </div>
                        ) : null}
                        {mentionFix && confirmFix && mentionSubject && (
                            <Dialog open title={t('compliance.priority_mentions_title', 'Change these chats to mentions only?')}
                                onClose={() => setConfirmFix(false)}
                                primary={{ label: t('compliance.priority_mentions_confirm', 'Switch to mentions only'), onClick: () => { setConfirmFix(false); onAutoFix?.(check.check_id, mentionSubject); } }}>
                                <p>{t('compliance.priority_mentions_explain', 'AI will reply only when mentioned in these team chats.')}</p>
                                {typeof check.evidence?.subject_label === 'string' && <p className="font-semibold">{check.evidence.subject_label}</p>}
                            </Dialog>
                        )}
                        {!mentionFix && confirmFix && canAutoFix ? (
                            <AutoFixConfirm
                                check={check}
                                busy={autoFixing}
                                onConfirm={() => { setConfirmFix(false); onAutoFix?.(check.check_id); }}
                                onCancel={() => { setConfirmFix(false); setTimeout(() => autoFixRef.current?.focus(), 0); }}
                                testId={`${testId}-confirm`}
                            />
                        ) : null}
                        {/* The projects this finding is about, by their current name. */}
                        <AffectedProjects
                            check={check}
                            onOpen={canOpenLink({ kind: 'external' }) && typeof onOpenLink === 'function'
                                ? (path) => onOpenLink({ kind: 'external', path }, check)
                                : undefined}
                            testId={`${testId}-projects`}
                        />
                        <FindingDecision check={check} onDecide={onDecide} testId={`${testId}-decision`} />
                    </section>
                </div>

                {/* History & evidence */}
                <section className="flex flex-col gap-2 min-w-0" data-testid={`${testId}-history`} aria-busy={trailState === 'loading' || undefined}>
                    <div className="flex items-center justify-between gap-2 min-w-0">
                        <ColumnHead Icon={History}>{t('compliance.tbl_history_evidence', 'History & evidence')}</ColumnHead>
                        {typeof onRerun === 'function' && (
                            <Button variant="ghost" size="sm" onClick={() => onRerun(check.check_id)} disabled={rerunning} data-testid={`${testId}-rerun`}
                                data-busy={rerunning || undefined} className="gap-1.5 px-2 text-[var(--ui-text-muted)]">
                                <RefreshCw aria-hidden="true" className={cx('size-4', rerunning && 'animate-spin')} />
                                {rerunLabel}
                            </Button>
                        )}
                    </div>
                    {trailState === 'loading' && <p className="m-0 text-[var(--text-tertiary)]">{t('compliance.trail_loading', 'Loading audit trail...')}</p>}
                    {trailState === 'failed' && <p className="m-0 text-[var(--text-tertiary)]" data-testid={`${testId}-trail-failed`}>{t('compliance.tbl_trail_unavailable', 'The audit trail could not be read.')}</p>}
                    {trailState === 'idle' && <p className="m-0 text-[var(--text-tertiary)]">{t('compliance.trail_empty', 'Nothing recorded yet.')}</p>}
                    {trailState === 'ready' && (
                        <>
                            {history.length === 0 ? (
                                <p className="m-0 text-[var(--text-tertiary)]">{t('compliance.trail_empty', 'Nothing recorded yet.')}</p>
                            ) : (
                                <ol className="m-0 p-0 list-none flex flex-col gap-1.5" data-testid={`${testId}-timeline`}>
                                    {history.map((h, i) => {
                                        const ht = toneOfCheckStatus(h.status);
                                        const [key, en] = STATUS_LABEL[h.status] || STATUS_LABEL.pending;
                                        return (
                                            <li key={h.id ?? i} className={`grid grid-cols-[8px_96px_1fr] items-center gap-2 ${TEXT_SM}`} data-status={h.status}>
                                                <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full" style={{ background: TONES[ht].raw }} />
                                                <span className={cx('text-[var(--ui-text-subtle)] tabular-nums whitespace-nowrap', TEXT_XS)}>{formatWhen(h.run_at, locale)}</span>
                                                <span className="truncate" title={h.details || undefined}>
                                                    <span className="font-medium" style={{ color: TONES[ht].ink }}>{t(key, en)}</span>
                                                    {h.run_type && <span className="text-[var(--text-tertiary)]"> · {h.run_type}</span>}
                                                    {h.details && <span className="text-[var(--text-tertiary)]"> · {h.details}</span>}
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ol>
                            )}
                            {hash && (
                                <div className={cx('flex items-center gap-1.5 pt-1', TEXT_XS)} data-testid={`${testId}-hash`}>
                                    <Fingerprint size={12} aria-hidden="true" style={{ color: chainIntact === false ? TONES.error.ink : TONES.success.ink }} />
                                    <span style={MONO} className="text-[var(--text-secondary)]" title={latest?.hash || latest?.payload_hash || undefined}>{t('admin_shared.compliance_sha256', 'sha256')} {hash}</span>
                                    <span className="text-[var(--text-tertiary)]">
                                        · {chainIntact === false ? t('compliance.tbl_chain_broken', 'chain broken') : t('compliance.tbl_chain_intact', 'chain intact')}
                                    </span>
                                </div>
                            )}
                            {evidenceUrl && (
                                <a href={evidenceUrl} target="_blank" rel="noopener noreferrer" data-testid={`${testId}-evidence-link`}
                                    className={cx('inline-flex items-center gap-1.5 self-start font-medium text-[var(--ui-text)] underline-offset-2 hover:underline', TEXT_SM)}>
                                    <FileJson size={14} aria-hidden="true" /> {t('compliance.tbl_evidence_json', 'Evidence (JSON)')}
                                </a>
                            )}
                        </>
                    )}
                </section>
            </div>
        </TableRow>
    );
}
