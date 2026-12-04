import React, { useMemo, useState } from 'react';
import { useComplianceRead } from '@/api/queries/complianceReads';
import { FileJson, Fingerprint } from 'lucide-react';
import { useTranslation, type TranslateParams } from '@/hooks/useTranslation';
import DataTable, { TableRow, TableCell, type TableColumn } from '@/components/shared/DataTable';
import Pager from '@/components/shared/Pager';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { TONES } from '@/components/shared/statusTone';
import { API, asArray, asObject } from '@/api/complianceApi';
import { rowKeyOf, shortHash, subjectLabel, toMs, type CheckRecord } from './checkSort';
import type { RowCheck } from './CheckRow';

/** One ledger row as the evidence endpoint sends it. */
interface EvidenceRow {
    id: number;
    check_id: string;
    captured_at?: string;
    hash?: string;
    payload_hash?: string;
    seq: number;
    subject_type?: string;
    subject_id?: string;
}

interface EvidencePage {
    rows: EvidenceRow[];
    total: number | null;
}

/**
 * EvidenceTab — the framework's evidence ledger (artboard 1b › Bewijs): a
 * flat, paged list of `compliance_evidence` rows for the regulation from
 * `GET /api/compliance/evidence?regulation=<code>&limit=&offset=` (BE-1a).
 *
 * Every row is one appended link of the org's hash chain, so the table shows
 * the hash and the sequence number — what an auditor asks for — and the
 * check it belongs to, with the title in the interface language when the
 * checks list knows it, and under it the subject the row is about (the agent
 * or automation name the checks list carries for that check + subject; the
 * check id moves to the title's tooltip). The count comes from the same response; when the
 * body carries none, the pager renders nothing rather than "of 0".
 *
 * States: loading (skeleton), failed (its own line — an unreadable ledger is
 * not an empty one), empty, rows.
 */

const PAGE_SIZE = 25;

const MONO = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' };

/** `{ rows, total }` from the list body — an array, `{rows,total}`, `{items,count}` or junk. */
function parseEvidenceBody(body: unknown) {
    const arr = asArray(body);
    if (arr) return { rows: arr, total: null };
    const obj = asObject(body) as Record<string, unknown> | null;
    if (!obj) return null;
    const rows = asArray(obj.rows) ?? asArray(obj.items) ?? asArray(obj.evidence);
    if (!rows) return null;
    const total = [obj.total, obj.count, obj.total_count].find((n) => Number.isFinite(Number(n)) && n !== null && n !== undefined);
    return { rows, total: total === undefined ? null : Number(total) };
}

function evidenceUrl(regulation: string, { limit = PAGE_SIZE, offset = 0 } = {}) {
    const q = new URLSearchParams({ regulation: String(regulation), limit: String(limit), offset: String(offset) });
    return `${API}/evidence?${q.toString()}`;
}

function formatWhen(value: string | number | Date | null | undefined, locale: string) {
    const ms = toMs(value);
    if (ms === null) return '—';
    try {
        return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
    } catch {
        return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
    }
}

function evidenceColumns(t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string): TableColumn[] {
    return [
        { id: 'captured_at', width: '160px', label: t('compliance.tbl_ev_col_when', 'Captured') },
        { id: 'check', width: '1fr', label: t('compliance.tbl_col_check', 'Check') },
        { id: 'subject', width: '140px', label: t('compliance.tbl_ev_col_subject', 'Subject'), foldBelow: 1180 },
        { id: 'hash', width: '150px', label: t('compliance.tbl_ev_col_hash', 'Hash') },
        { id: 'seq', width: '56px', label: t('compliance.tbl_ev_col_seq', 'Seq'), align: 'right' },
        { id: 'actions', width: '40px', label: '', align: 'right' },
    ];
}

interface EvidenceTabProps {
    regulation: string;
    checks?: RowCheck[] | null;
    exportsEnabled?: boolean;
    pageSize?: number;
    isMobile?: boolean;
    testId?: string;
    dl?: (url: string) => string | null;
}

/** The rows and total of the loaded page; nothing while it loads or after a failed read. */
function readyPage(state: string, page: EvidencePage | null): { rows: EvidenceRow[]; total: number | null } {
    if (state !== 'ready') return { rows: [], total: null };
    return { rows: page?.rows ?? [], total: page?.total ?? null };
}

export default function EvidenceTab({
    regulation,
    checks = null,
    exportsEnabled = true,
    dl = (url) => url,
    pageSize = PAGE_SIZE,
    isMobile = false,
    testId = 'evidence-tab',
}: EvidenceTabProps) {
    const { t, locale } = useTranslation();
    // The page offset restarts at 0 for another regulation.
    const [paging, setPaging] = useState({ regulation, offset: 0 });
    const offset = paging.regulation === regulation ? paging.offset : 0;
    const setOffset = (next: number) => setPaging({ regulation, offset: next });
    const evidenceQuery = useComplianceRead<EvidencePage>(
        ['evidence', regulation, pageSize, offset],
        evidenceUrl(regulation, { limit: pageSize, offset }),
        parseEvidenceBody,
        !!regulation,
    );
    const state = evidenceQuery.isError ? 'failed' : (evidenceQuery.isSuccess && !evidenceQuery.isFetching ? 'ready' : 'loading'); // loading | ready | failed
    const page: EvidencePage | null = evidenceQuery.data ?? null;

    const { titleOf, subjectOf } = useMemo(() => {
        const byCheck = new Map<string, RowCheck>();
        const byRow = new Map<string, RowCheck>();
        for (const c of Array.isArray(checks) ? checks : []) {
            if (!c?.check_id) continue;
            if (!byCheck.has(c.check_id)) byCheck.set(c.check_id, c);
            if (c.scope_id) byRow.set(rowKeyOf(c), c);
        }
        return {
            titleOf: (checkId: string) => {
                const c = byCheck.get(checkId);
                if (!c) return null;
                return c.titleKey ? t(c.titleKey, checkId) : (c.title || null);
            },
            // The ledger row carries ids only; the name comes from the live checks list.
            subjectOf: (row: EvidenceRow) => {
                if (!row?.subject_id) return null;
                const c = byRow.get(rowKeyOf({ check_id: row.check_id, scope_id: row.subject_id } as CheckRecord));
                return c ? subjectLabel(c) : null;
            },
        };
    }, [checks, t]);

    /** Title (or the bare id when no title is known), then the subject; the id is the tooltip. */
    const checkCell = (row: EvidenceRow) => {
        const title = titleOf(row.check_id);
        const subject = subjectOf(row);
        return (
            <>
                {title
                    ? <span className={cx('font-medium text-[var(--ui-text)] truncate', TEXT_MD)} title={row.check_id}>{title}</span>
                    : <span className={cx('text-[var(--ui-text-subtle)] truncate', TEXT_XS)} style={MONO} title={row.check_id}>{row.check_id}</span>}
                {subject && <span className={cx('text-[var(--ui-text-muted)] truncate', TEXT_SM)} title={subject} data-testid={`${testId}-subject-label`}>{subject}</span>}
            </>
        );
    };

    const columns = useMemo(() => evidenceColumns(t), [t]);
    const cells = Object.fromEntries(columns.map((c) => [c.id, c]));
    const { rows, total } = readyPage(state, page);

    const renderRow = (row: EvidenceRow) => {
        const hash = shortHash(row.hash || row.payload_hash);
        const url = exportsEnabled && row.check_id ? dl(`${API}/evidence/${encodeURIComponent(row.check_id)}`) : null;
        return (
            <TableRow columns={columns} testId={`${testId}-row-${row.id ?? row.seq}`}>
                <TableCell column={cells.captured_at} className={cx('text-[var(--ui-text-muted)] tabular-nums whitespace-nowrap', TEXT_SM)}>{formatWhen(row.captured_at, locale)}</TableCell>
                <TableCell column={cells.check} className="flex flex-col gap-0.5">
                    {checkCell(row)}
                </TableCell>
                <TableCell column={cells.subject} className={cx('text-[var(--ui-text-subtle)] truncate', TEXT_XS)}>
                    {row.subject_type ? `${row.subject_type}${row.subject_id ? ` · ${row.subject_id}` : ''}` : null}
                </TableCell>
                <TableCell column={cells.hash} className={cx('flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {hash && (
                        <>
                            <Fingerprint size={12} aria-hidden="true" style={{ color: TONES.success.ink, flexShrink: 0 }} />
                            <span style={MONO} title={row.hash || row.payload_hash}>{hash}</span>
                        </>
                    )}
                </TableCell>
                <TableCell column={cells.seq} className={cx('text-[var(--ui-text-subtle)] tabular-nums', TEXT_XS)}>{Number.isFinite(Number(row.seq)) && row.seq !== null ? row.seq : null}</TableCell>
                <TableCell column={cells.actions} className="flex justify-end">
                    {url && (
                        <a href={url} target="_blank" rel="noopener noreferrer" aria-label={t('compliance.tbl_evidence_json', 'Evidence (JSON)')} title={t('compliance.tbl_evidence_json', 'Evidence (JSON)')}
                            className={cx('inline-flex items-center justify-center size-7 rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING)}>
                            <FileJson size={16} aria-hidden="true" />
                        </a>
                    )}
                </TableCell>
            </TableRow>
        );
    };

    // Phone (1h): the ledger folds to check · when · seq + hash, with the
    // JSON link kept as the row's one 44px target. Same strings as the row.
    const renderCard = (row: EvidenceRow) => {
        const hash = shortHash(row.hash || row.payload_hash);
        const url = exportsEnabled && row.check_id ? dl(`${API}/evidence/${encodeURIComponent(row.check_id)}`) : null;
        const seq = Number.isFinite(Number(row.seq)) && row.seq !== null ? row.seq : null;
        return (
            <div className="w-full min-w-0 flex items-center gap-2" data-testid={`${testId}-card-${row.id ?? row.seq}`}>
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                    {checkCell(row)}
                    <span className={cx('flex items-center gap-1.5 text-[var(--ui-text-muted)] tabular-nums min-w-0', TEXT_XS)}>
                        <span className="whitespace-nowrap">{formatWhen(row.captured_at, locale)}</span>
                        {hash && (
                            <>
                                <Fingerprint size={12} aria-hidden="true" style={{ color: TONES.success.ink, flexShrink: 0 }} />
                                <span className="truncate" style={MONO} title={row.hash || row.payload_hash}>{hash}</span>
                            </>
                        )}
                        {seq !== null && <span className="text-[var(--ui-text-subtle)]">· {seq}</span>}
                    </span>
                </div>
                {url && (
                    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={t('compliance.tbl_evidence_json', 'Evidence (JSON)')} title={t('compliance.tbl_evidence_json', 'Evidence (JSON)')}
                        className={cx('inline-flex items-center justify-center size-11 flex-shrink-0 rounded-[var(--ui-radius-md)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING)}>
                        <FileJson size={16} aria-hidden="true" />
                    </a>
                )}
            </div>
        );
    };

    let empty: React.JSX.Element | null = null;
    if (state === 'failed') {
        empty = <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-failed`}>{t('compliance.tbl_evidence_unavailable', 'The evidence ledger could not be read.')}</p>;
    } else if (state === 'ready') {
        empty = <EmptyState icon={Fingerprint} title={t('compliance.tbl_evidence_empty', 'No evidence recorded for this framework yet.')} message={t('compliance.trail_evidence_hint', 'Each run appends an immutable, SHA-256-hashed evidence record (GDPR Art. 5(2) accountability).')} />;
    }

    return (
        <div className="flex flex-col gap-3" data-testid={testId} data-state={state}>
            <DataTable
                columns={columns}
                rows={rows}
                rowKey={(r, i) => r.id ?? r.seq ?? i}
                renderRow={renderRow}
                renderCard={renderCard}
                isMobile={isMobile}
                loading={state === 'loading'}
                empty={empty}
                footer={state === 'ready' ? <Pager offset={offset} limit={pageSize} total={total} onOffset={setOffset} testId={`${testId}-pager`} /> : null}
                ariaLabel={t('compliance.tbl_evidence_aria', 'Evidence ledger')}
                testId={`${testId}-table`}
            />
        </div>
    );
}
