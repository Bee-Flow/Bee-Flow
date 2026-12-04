/**
 * The DSR drawer (artboard 1c, right column): the clock as a block, the data
 * subject (masked), the timeline, what Bee Flow found, the summary and the
 * actions. Closed requests open read-only (Export only).
 *
 * Personal data leaves Bee Flow only by e-mail to the data subject
 * (BFSF-441): the drawer shows the masked address, the export is the file of
 * this request — not the data — and fulfilling e-mails the subject server-side.
 *
 * `mode`: 'inline' (beside the table) | 'overlay' (over the table; the host
 * is `relative`) | 'modal' (phones: Modal placement="right"), decided by the
 * page from the width it has (useDrawerMode).
 *
 * The data subject's identity, and confirming it, is DsrIdentity; the
 * timeline rows are read by dsrTimeline (actors by name, never a raw id).
 */
import {
    BookOpen, ClipboardList, FileJson, MailCheck, MessageSquareText, Play, ShieldCheck, Table, FolderKanban, MessagesSquare,
    type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import useNow from '@/hooks/useNow';
import { articleOf, channelOf, clockPropsOf, dueAtOf, isClosed, receivedAtOf, stateOf } from './dsrArticles';
import DsrIdentity from './DsrIdentity';
import { channelLabel, formatDateTime, shownEmailOf, typeLabel } from './DsrTable';
import { fallbackTimeline, normaliseTimelineRow, type TimelineRow } from './dsrTimeline';
import { useTranslation } from '@/hooks/useTranslation';
import DeadlineClock from '@/components/shared/DeadlineClock';
import Modal from '@/components/shared/Modal';
import SideDrawer, { DrawerId, DrawerSection } from '@/components/shared/SideDrawer';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { TextArea, TextInput } from '../audits/auditForms';
import type { Translate, RequestId, DiscoverySource, DiscoveryBody, DiscoveryKey, DiscoveryFacts, DrawerBodyProps, DrawerHeaderProps, DsrDrawerProps } from './DsrDrawer.types';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
export type { FulfilBody, DiscoveryBody } from './DsrDrawer.types';

/** The export is a download link drawn as a secondary kit button. */
const LINK_BUTTON = cx(
    'flex-1 inline-flex items-center justify-center gap-2 whitespace-nowrap h-[var(--ui-height-control)] px-4 rounded-[var(--ui-radius-md)] font-medium transition-colors',
    BUTTON_VARIANT_CLASSES.secondary, TEXT_MD, FOCUS_RING,
);

function toMs(v: string | number | Date | null | undefined) {
    if (v === null || v === undefined || v === '') return null;
    const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(v).getTime();
    return Number.isFinite(n) ? n : null;
}

function count(v: unknown) {
    if (Array.isArray(v)) return v.length;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

const SOURCE_KIND: ReadonlyArray<readonly [DiscoveryKey, RegExp]> = [
    // Before the broad patterns below: 'project_participation' and
    // 'team_chat_messages' must never be read as documents or rows.
    ['team_chat', /team_chat/i],
    ['projects', /project_participation/i],
    ['memories', /memor/i],
    ['rows', /datatable|table|row/i],
    ['form_answers', /form/i],
    ['kb_documents', /kb|knowledge|document/i],
];

/**
 * Discovery body → the four facts the artboard shows. Reads BE-2's
 * `{ sources:[{kind, count, items:[{title}]}], retention_notes:[] }` and the
 * flat `{ memories, rows, tables, form_answers, kb_documents, retained_rows }`
 * spelling alike. Unknown counts render nothing.
 */
export function readDiscovery(discovery: DiscoveryBody | null | undefined): DiscoveryFacts | null {
    if (!discovery || typeof discovery !== 'object') return null;
    const out: DiscoveryFacts = { memories: null, rows: null, tables: [], form_answers: null, kb_documents: null, team_chat: null, projects: null, retention_notes: [] };
    if (Array.isArray(discovery.sources)) {
        for (const src of discovery.sources) {
            const kindWord = String(src?.kind ?? src?.id ?? '');
            const hit = SOURCE_KIND.find(([, re]) => re.test(kindWord));
            if (!hit) continue;
            const n = count(src?.count ?? src?.items);
            if (n === null) continue;
            out[hit[0]] = (out[hit[0]] ?? 0) + n;
            if (hit[0] === 'rows' && Array.isArray(src?.items)) {
                out.tables.push(...src.items.map(i => i?.title ?? i?.name).filter(Boolean) as string[]);
                out.retention_notes.push(...src.items.map(i => i?.retention_note).filter(Boolean) as string[]);
            }
        }
    }
    if (out.memories === null) out.memories = count(discovery.memories ?? discovery.memory_count);
    if (out.rows === null) out.rows = count(discovery.rows ?? discovery.row_count ?? discovery.datatable_rows);
    if (!out.tables.length && Array.isArray(discovery.tables)) out.tables = discovery.tables.map(x => (typeof x === 'string' ? x : x?.name)).filter(Boolean) as string[];
    if (out.form_answers === null) out.form_answers = count(discovery.form_answers ?? discovery.form_answer_count);
    if (out.kb_documents === null) out.kb_documents = count(discovery.kb_documents ?? discovery.documents ?? discovery.kb_document_count);
    if (Array.isArray(discovery.retention_notes)) out.retention_notes.push(...discovery.retention_notes.map(x => (typeof x === 'string' ? x : x?.text ?? x?.note)).filter(Boolean) as string[]);
    if (discovery.retention_note) out.retention_notes.push(String(discovery.retention_note));
    out.retained_rows = count(discovery.retained_rows);
    return out;
}

export function discoveryChips(t: Translate, discovery: DiscoveryBody | null | undefined) {
    const d = readDiscovery(discovery);
    if (!d) return [];
    const chips: Array<{ id: string; icon: LucideIcon; color: string | null; muted: boolean; label: string }> = [];
    if (d.memories !== null) chips.push({ id: 'memories', icon: MessageSquareText, color: null, muted: d.memories === 0, label: t('compliance.dsr_found_memories', '{n} memories', { n: d.memories }) });
    if (d.rows !== null) {
        chips.push({ id: 'rows', icon: Table, color: 'var(--type-data)', muted: d.rows === 0, label: d.tables.length ? t('compliance.dsr_found_rows_in', '{n} rows · {tables}', { n: d.rows, tables: [...new Set(d.tables)].join(', ') }) : t('compliance.dsr_found_rows', '{n} rows', { n: d.rows }) });
    }
    if (d.form_answers !== null) chips.push({ id: 'form_answers', icon: ClipboardList, color: 'var(--type-pause)', muted: d.form_answers === 0, label: t('compliance.dsr_found_form_answers', '{n} form answers', { n: d.form_answers }) });
    if (d.kb_documents !== null) chips.push({ id: 'kb_documents', icon: BookOpen, color: null, muted: d.kb_documents === 0, label: t('compliance.dsr_found_kb_docs', '{n} knowledge-base documents', { n: d.kb_documents }) });
    if (d.team_chat !== null) chips.push({ id: 'team_chat', icon: MessagesSquare, color: null, muted: d.team_chat === 0, label: t('compliance.dsr_found_team_chat', '{n} team chat messages they wrote', { n: d.team_chat }) });
    if (d.projects !== null) chips.push({ id: 'projects', icon: FolderKanban, color: null, muted: d.projects === 0, label: t('compliance.dsr_found_projects', '{n} project items', { n: d.projects }) });
    return chips;
}

function useLazy<T>(loader: ((id: RequestId) => Promise<T>) | undefined, id: RequestId | undefined) {
    const [value, setValue] = useState<T | null | undefined>(undefined);
    useAdjustOnChange([loader, id], () => setValue(undefined));
    useEffect(() => {
        if (!loader || id === null || id === undefined) return undefined;
        let alive = true;
        Promise.resolve()
            .then(() => loader(id))
            .then(v => { if (alive) setValue(v ?? null); })
            .catch(() => { if (alive) setValue(null); });
        return () => { alive = false; };
    }, [loader, id]);
    return value;
}

function DrawerBody({ request, busy, exportUrl, onFulfil, onReject, onExtend, onStart, onVerifyIdentity, loadTimeline, loadDiscovery, orgUsers, testId }: DrawerBodyProps) {
    const { t, resolvedLocale, locale } = useTranslation();
    const lang = resolvedLocale || locale;
    const closed = isClosed(request);
    const state = stateOf(request);
    const [summary, setSummary] = useState(request?.result_summary || '');
    const [rejecting, setRejecting] = useState(false);
    const [rejectReason, setRejectReason] = useState('');
    const [extending, setExtending] = useState(false);
    const [extendReason, setExtendReason] = useState('');

    const now = useNow(60_000);
    const timelineRaw = useLazy(loadTimeline, request?.id);
    const discovery = useLazy(loadDiscovery, request?.id);

    const timeline = useMemo(() => {
        const rows = Array.isArray(timelineRaw) ? timelineRaw.map((r: unknown) => normaliseTimelineRow(t, r, orgUsers)).filter(Boolean) as TimelineRow[] : null;
        return rows && rows.length ? rows : fallbackTimeline(t, request, now, orgUsers);
    }, [timelineRaw, request, t, orgUsers, now]);

    const chips = useMemo(() => discoveryChips(t, discovery), [discovery, t]);
    const read = useMemo(() => readDiscovery(discovery), [discovery]);
    const retainedRows = read?.retained_rows ?? 0;
    const retentionNotes = read?.retention_notes?.length
        ? read.retention_notes
        : (retainedRows > 0 ? [t('compliance.dsr_retention_note', '{n} rows fall under a statutory retention duty — those are anonymised, not deleted.', { n: retainedRows })] : []);

    const received = receivedAtOf(request);
    const due = dueAtOf(request);
    const extendedUntil = toMs(request?.extended_until);

    return (
        <>
            <DeadlineClock variant="block" {...clockPropsOf(request)} testId={`${testId}-clock`}>
                {t('compliance.dsr_clock_meta', 'Received {received} · due {due} · {extended}', {
                    received: formatDateTime(received, lang),
                    due: formatDateTime(due, lang),
                    extended: extendedUntil !== null
                        ? t('compliance.dsr_clock_extended', 'extended to {date}', { date: formatDateTime(extendedUntil, lang) })
                        : t('compliance.dsr_clock_not_extended', 'not extended'),
                })}
            </DeadlineClock>

            {state === 'pending' && onStart && (
                <Button variant="ghost" size="sm" icon={Play} onClick={onStart} disabled={busy} data-testid={`${testId}-start`} className="self-start">
                    {t('compliance.dsr_start', 'Start working')}
                </Button>
            )}

            <DrawerSection label={t('compliance.dsr_sec_subject', 'Data subject')} testId={`${testId}-subject`}>
                <div className="flex items-center gap-2 flex-wrap">
                    <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)} data-testid={`${testId}-email`}>{shownEmailOf(request)}</span>
                    <DsrIdentity request={request} canConfirm={!closed} busy={busy} onVerifyIdentity={onVerifyIdentity} testId={testId} />
                </div>
                <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('compliance.dsr_full_address_note', 'The full address is visible only to the DPO and the handler.')}</div>
                {request?.notes && (
                    <div className={cx('text-[var(--ui-text)] whitespace-pre-wrap', TEXT_SM)} data-testid={`${testId}-notes`}>
                        <span className="text-[var(--ui-text-muted)]">{t('compliance.dsr_notes', 'Notes from the requester')}: </span>{request.notes}
                    </div>
                )}
            </DrawerSection>

            <DrawerSection label={t('compliance.dsr_sec_timeline', 'Timeline')} testId={`${testId}-timeline`}>
                <div className={cx('flex flex-col gap-1 text-[var(--ui-text)]', TEXT_SM)} role="list">
                    {timeline.map((row, i) => (
                        <div key={i} role="listitem" className={`flex gap-2 ${row.tone === 'error' ? 'text-[var(--error-ink)]' : ''}`} data-tone={row.tone || undefined}>
                            <span className={cx('w-[96px] shrink-0 tabular-nums', row.tone === 'error' ? '' : 'text-[var(--ui-text-subtle)]')}>{formatDateTime(row.at, lang)}</span>
                            <span className="min-w-0">{row.text}</span>
                        </div>
                    ))}
                </div>
            </DrawerSection>

            {chips.length > 0 && (
                <DrawerSection label={t('compliance.dsr_sec_found', 'Found in Bee Flow')} testId={`${testId}-found`}>
                    <div className={cx('flex flex-wrap gap-1.5', TEXT_XS)}>
                        {chips.map(c => {
                            const Icon = c.icon;
                            return (
                                <span key={c.id} data-testid={`${testId}-chip-${c.id}`}
                                    className={cx('inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--ui-border)]', c.muted ? 'text-[var(--ui-text-subtle)]' : 'text-[var(--ui-text)]')}>
                                    <Icon className="size-3" aria-hidden="true" style={c.color && !c.muted ? { color: c.color } : undefined} />{c.label}
                                </span>
                            );
                        })}
                    </div>
                    {retentionNotes.map((note, i) => (
                        <div key={i} className={cx('text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-retention`}>{note}</div>
                    ))}
                </DrawerSection>
            )}

            <DrawerSection label={t('compliance.dsr_sec_summary', 'Summary of the handling')} testId={`${testId}-summary`}>
                {closed ? (
                    <div className={cx('text-[var(--ui-text)] whitespace-pre-wrap', TEXT_MD)} data-testid={`${testId}-summary-text`}>
                        {request?.result_summary || <span className="text-[var(--ui-text-subtle)]">—</span>}
                    </div>
                ) : (
                    <TextArea
                        value={summary}
                        onChange={setSummary}
                        rows={3}
                        placeholder={t('compliance.dsr_summary_placeholder', 'What was done to fulfil (or why rejected) — kept as the accountability record.')}
                        data-testid={`${testId}-summary-input`}
                    />
                )}
            </DrawerSection>

            <div className="mt-auto flex flex-col gap-2 pt-1" data-testid={`${testId}-actions`}>
                {!closed && (
                    <>
                        <Button variant="primary" icon={MailCheck} disabled={busy} data-testid={`${testId}-fulfil`}
                            onClick={() => onFulfil?.({ status: 'fulfilled', result_summary: summary || undefined, notify_subject: true })}>
                            {t('compliance.dsr_fulfil_and_mail', 'Fulfil and e-mail the data subject')}
                        </Button>
                        {rejecting && (
                            <div className="flex flex-col gap-2" data-testid={`${testId}-reject-form`}>
                                <TextInput value={rejectReason} onChange={setRejectReason}
                                    placeholder={t('compliance.dsr_reject_reason', 'Reason for rejecting — goes into the reply to the data subject')}
                                    data-testid={`${testId}-reject-reason`} />
                                <div className="flex gap-2">
                                    <Button variant="secondary" className="flex-1" disabled={busy || !rejectReason.trim()} data-testid={`${testId}-reject-confirm`}
                                        onClick={() => onReject?.({ status: 'rejected', result_summary: rejectReason.trim(), notify_subject: true })}>
                                        {t('compliance.dsr_reject_confirm', 'Reject and e-mail the data subject')}
                                    </Button>
                                    <Button variant="ghost" onClick={() => setRejecting(false)}>{t('common.cancel', 'Cancel')}</Button>
                                </div>
                            </div>
                        )}
                        {extending && (
                            <div className="flex flex-col gap-2" data-testid={`${testId}-extend-form`}>
                                <TextInput value={extendReason} onChange={setExtendReason}
                                    placeholder={t('compliance.dsr_extend_reason', 'Reason for the extension (Art. 12(3): complexity or number of requests)')}
                                    data-testid={`${testId}-extend-reason`} />
                                <div className="flex gap-2">
                                    <Button variant="secondary" className="flex-1" disabled={busy || !extendReason.trim()} data-testid={`${testId}-extend-confirm`}
                                        onClick={() => onExtend?.(extendReason.trim())}>
                                        {t('compliance.dsr_extend_confirm', 'Extend by two months')}
                                    </Button>
                                    <Button variant="ghost" onClick={() => setExtending(false)}>{t('common.cancel', 'Cancel')}</Button>
                                </div>
                            </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                            <Button variant="secondary" className="flex-1" disabled={busy} data-testid={`${testId}-reject`}
                                onClick={() => { setRejecting(v => !v); setExtending(false); }} aria-expanded={rejecting}>
                                {t('compliance.dsr_reject_ellipsis', 'Reject…')}
                            </Button>
                            {extendedUntil === null && onExtend && (
                                <Button variant="secondary" className="flex-1" disabled={busy} data-testid={`${testId}-extend`}
                                    onClick={() => { setExtending(v => !v); setRejecting(false); }} aria-expanded={extending}>
                                    {t('compliance.dsr_extend_60', 'Extend +2 months')}
                                </Button>
                            )}
                            {exportUrl && (
                                <a href={exportUrl} download className={LINK_BUTTON} data-testid={`${testId}-export`}>
                                    <FileJson className="size-4" aria-hidden="true" />{t('compliance.dsr_export', 'Export')}
                                </a>
                            )}
                        </div>
                    </>
                )}
                {closed && exportUrl && (
                    <div className="flex gap-2">
                        <a href={exportUrl} download className={LINK_BUTTON} data-testid={`${testId}-export`}>
                            <FileJson className="size-4" aria-hidden="true" />{t('compliance.dsr_export', 'Export')}
                        </a>
                    </div>
                )}
                <div className={cx('flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <ShieldCheck aria-hidden="true" className="size-4 shrink-0 mt-px text-[var(--kind-compliance)]" />
                    <span>{t('compliance.dsr_privacy_note', 'Personal data leaves Bee Flow only by e-mail to the data subject. The export is the file of this request, not the data.')}</span>
                </div>
            </div>
        </>
    );
}

function DrawerHeader({ request, t }: DrawerHeaderProps) {
    const article = articleOf(request?.request_type);
    return (
        <div className="flex items-center gap-2 min-w-0">
            <DrawerId>#{request?.id}</DrawerId>
            <span className={cx('font-semibold text-[var(--ui-text)] truncate', TEXT_MD)}>{typeLabel(t, request?.request_type)}</span>
            <span className={cx('text-[var(--ui-text-muted)] truncate', TEXT_SM)}>
                {article
                    ? t('compliance.dsr_article_via', 'Art. {n} · via {channel}', { n: article, channel: channelLabel(t, channelOf(request)) })
                    : t('compliance.dsr_via', 'via {channel}', { channel: channelLabel(t, channelOf(request)) })}
            </span>
        </div>
    );
}

/** The drawer body wrapper: carries the request state and a read-only flag once it is closed. */
function DrawerContents({ request, testId, children }: { request: NonNullable<DsrDrawerProps['request']>; testId: string; children: React.ReactNode }) {
    const closed = isClosed(request);
    return (
        <div className="contents" data-testid={`${testId}-body`} data-state={closed ? 'done' : stateOf(request)} data-readonly={closed || undefined}>{children}</div>
    );
}

export default function DsrDrawer({
    request = null,
    open = false,
    onClose,
    mode = 'inline',
    width = 380,
    busy = false,
    exportUrl = null,
    onFulfil,
    onReject,
    onExtend,
    onStart,
    onVerifyIdentity,
    loadTimeline,
    loadDiscovery,
    orgUsers = null,
    testId = 'dsr-drawer',
}: DsrDrawerProps) {
    const { t } = useTranslation();
    if (!open || !request) return null;
    const body = (
        <DrawerBody
            key={request.id}
            request={request}
            busy={busy}
            exportUrl={exportUrl}
            onFulfil={onFulfil}
            onReject={onReject}
            onExtend={onExtend}
            onStart={onStart}
            onVerifyIdentity={onVerifyIdentity}
            loadTimeline={loadTimeline}
            loadDiscovery={loadDiscovery}
            orgUsers={orgUsers}
            testId={testId}
        />
    );
    const ariaLabel = t('compliance.dsr_drawer_aria', 'Request #{id}', { id: request.id });
    if (mode === 'modal') {
        return (
            <Modal open onClose={onClose} placement="right" size="md" title={<DrawerHeader request={request} t={t} />} className={testId}>
                <div className="flex flex-col gap-4 min-h-full" data-testid={testId} data-mode="modal">
                    <DrawerContents request={request} testId={testId}>{body}</DrawerContents>
                </div>
            </Modal>
        );
    }
    return (
        <SideDrawer open onClose={onClose} mode={mode} width={width} ariaLabel={ariaLabel} header={<DrawerHeader request={request} t={t} />} testId={testId}>
            <DrawerContents request={request} testId={testId}>{body}</DrawerContents>
        </SideDrawer>
    );
}
