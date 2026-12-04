/**
 * The DSR register table (artboard 1c): the deadline clock is the FIRST
 * column, the request (number · type · article, masked e-mail · identity) the
 * second. Closed rows read in tertiary text with "completed in n days".
 *
 * The list never holds a full e-mail address (BFSF-441): whatever the server
 * sent, `maskEmail` runs over it before it reaches the DOM.
 */
import { FileText, Globe, Mail, MessageSquare, Phone } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import {
    articleOf, channelOf, clockPropsOf, identityOf, isClosed, receivedAtOf, stateOf, typeKeyOf,
} from './dsrArticles';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useTranslation } from '@/hooks/useTranslation';
import type { DataTableContext, TableColumn } from '@/components/shared/DataTable';
import DataTable, { TableCell, TableRow } from '@/components/shared/DataTable';
import DeadlineClock, { useNow } from '@/components/shared/DeadlineClock';
import { clockState } from '@/components/shared/deadlineMath';
import type { Tone } from '@/components/shared/statusTone';
import { formatCalDate, intlLocale } from '../../shared/calendarMath';
import { maskEmail } from '../../shared/maskEmail';
import RegisterStatePill from '../../shared/RegisterStatePill';
import type { DsrRow } from './dsr.types';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface DsrColumn {
    id: string;
    width: string;
    labelKey: string;
    en: string;
    ariaSort?: 'ascending' | 'descending';
}

interface ChannelEntry {
    icon: LucideIcon;
    key: string;
    en: string;
}

interface WordEntry {
    key: string;
    en: string;
}

/**
 * The register is always sorted by deadline (sortByDeadline): the Deadline
 * header says so with a ↓ and aria-sort, instead of a separate "By deadline"
 * note in the toolbar.
 */
const DSR_COLUMNS: readonly DsrColumn[] = Object.freeze([
    { id: 'deadline', width: '118px', labelKey: 'compliance.dsr_col_deadline', en: 'Deadline', ariaSort: 'ascending' },
    { id: 'request', width: '1fr', labelKey: 'compliance.dsr_col_request', en: 'Request' },
    { id: 'received', width: '104px', labelKey: 'compliance.dsr_col_received', en: 'Received' },
    { id: 'via', width: '110px', labelKey: 'compliance.dsr_col_via', en: 'Via' },
    { id: 'status', width: '96px', labelKey: 'compliance.dsr_col_status', en: 'Status' },
]);

const CHANNEL: Readonly<Record<string, ChannelEntry>> & { other: ChannelEntry } = Object.freeze({
    form: { icon: Globe, key: 'compliance.dsr_channel_form', en: 'Form /dsr' },
    email: { icon: Mail, key: 'compliance.dsr_channel_email', en: 'E-mail to DPO' },
    phone: { icon: Phone, key: 'compliance.dsr_channel_phone', en: 'Phone' },
    letter: { icon: FileText, key: 'compliance.dsr_channel_letter', en: 'Letter' },
    other: { icon: MessageSquare, key: 'compliance.dsr_channel_other', en: 'Other' },
});

const IDENTITY: Readonly<Record<string, WordEntry>> & { unknown: WordEntry } = Object.freeze({
    verified_link: { key: 'compliance.dsr_identity_verified', en: 'identity confirmed' },
    verified_manual: { key: 'compliance.dsr_identity_verified', en: 'identity confirmed' },
    pending: { key: 'compliance.dsr_identity_pending', en: 'identity not yet confirmed' },
    employee: { key: 'compliance.dsr_identity_employee', en: 'employee' },
    unknown: { key: 'compliance.dsr_identity_unknown', en: 'identity unknown' },
});

const STATE: Readonly<Record<string, WordEntry>> & { pending: WordEntry } = Object.freeze({
    pending: { key: 'compliance.dsr_state_pending', en: 'Open' },
    in_progress: { key: 'compliance.dsr_state_in_progress', en: 'In progress' },
    fulfilled: { key: 'compliance.dsr_state_fulfilled', en: 'Completed' },
    rejected: { key: 'compliance.dsr_state_rejected', en: 'Rejected' },
});

export function channelLabel(t: TranslateFn, channel: string) {
    const c = CHANNEL[channel] || CHANNEL.other;
    return t(c.key, c.en);
}

function identityLabel(t: TranslateFn, identity: string) {
    const i = IDENTITY[identity] || IDENTITY.unknown;
    return t(i.key, i.en);
}

function stateLabel(t: TranslateFn, state: string) {
    const s = STATE[state] || STATE.pending;
    return t(s.key, s.en);
}

/** English fallbacks for the existing `compliance.dsr_type_*` keys (en-defaults.js). */
const TYPE_EN: Readonly<Record<string, string>> = Object.freeze({
    'compliance.dsr_type_access': 'Access request',
    'compliance.dsr_type_rectification': 'Rectification request',
    'compliance.dsr_type_deletion': 'Deletion request',
    'compliance.dsr_type_portability': 'Portability request',
    'compliance.dsr_type_restriction': 'Restriction request',
    'compliance.dsr_type_objection': 'Objection',
});

export function typeLabel(t: TranslateFn, requestType: string | null | undefined) {
    const key = typeKeyOf(requestType);
    return key ? t(key, TYPE_EN[key]) : String(requestType || '');
}

/** The masked address for a row — the ONLY way an e-mail reaches the list. */
export function shownEmailOf(row: DsrRow | null | undefined) {
    return maskEmail(row?.subject_email_masked ?? row?.subject_email);
}

function sameDay(a: number, b: number) {
    const x = new Date(a), y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

function formatTime(ms: number, locale: string | undefined) {
    return new Intl.DateTimeFormat(intlLocale(locale), { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));
}

/** "12 Aug" · "today 08:51" · "12 Jan '27" — the artboard's received column. */
export function formatReceived(t: TranslateFn, ms: number | null | undefined, now: number, locale: string | undefined) {
    if (ms === null || ms === undefined) return '';
    if (sameDay(ms, now)) return t('compliance.dsr_received_today', 'today {time}', { time: formatTime(ms, locale) });
    return formatCalDate(ms, { locale, now, year: 'auto' });
}

/** "12 Aug 14:02" for the drawer's timeline and clock meta. */
export function formatDateTime(ms: number | null | undefined, locale?: string) {
    if (ms === null || ms === undefined) return '';
    return `${formatCalDate(ms, { locale, year: 'auto' })} ${formatTime(ms, locale)}`;
}

function formatDate(ms: number | null | undefined, locale?: string) {
    if (ms === null || ms === undefined) return '';
    return formatCalDate(ms, { locale, year: 'auto' });
}

function ChannelLabel({ channel, className = '' }: { channel: string; className?: string }) {
    const { t } = useTranslation();
    const c = CHANNEL[channel] || CHANNEL.other;
    const Icon = c.icon;
    return (
        <span className={`inline-flex items-center gap-1 min-w-0 ${className}`} data-channel={channel}>
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{t(c.key, c.en)}</span>
        </span>
    );
}

/** The lifecycle state, drawn like every register's (RegisterStatePill): urgency stays with the clock. */
function DsrStatePill({ state, testId = 'dsr-state' }: { state: string; testId?: string }) {
    const { t } = useTranslation();
    return <RegisterStatePill state={state} testId={testId}>{stateLabel(t, state)}</RegisterStatePill>;
}

/** The row's stripe follows the clock's urgency only: red when overdue, amber when urgent, none otherwise. */
function accentOf(row: DsrRow, now: number): Tone | null {
    const { state } = clockState({ ...clockPropsOf(row), now });
    return state === 'overdue' ? 'error' : state === 'urgent' ? 'warning' : null;
}

function RequestLines({ row, closed, t }: { row: DsrRow; closed: boolean; t: TranslateFn }) {
    const article = articleOf(row.request_type);
    const email = shownEmailOf(row);
    const identity = identityLabel(t, identityOf(row));
    const second = closed && row.result_summary ? row.result_summary : `${email} · ${identity}`;
    return (
        <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
                <span className={cx('font-mono text-[var(--ui-text-muted)] shrink-0', TEXT_XS)}>#{row.id}</span>
                <span className={cx('font-medium truncate', closed && 'text-[var(--ui-text-muted)]')}>{typeLabel(t, row.request_type)}</span>
                {article && <span className={cx('text-[var(--ui-text-subtle)] shrink-0', TEXT_XS)}>{t('compliance.dsr_article', 'Art. {n}', { n: article })}</span>}
            </div>
            <div className={cx('text-[var(--ui-text-subtle)] truncate', TEXT_SM)} data-testid="dsr-row-subject" title={second}>{second}</div>
        </div>
    );
}

interface DsrTableProps {
    rows?: DsrRow[] | null;
    loading?: boolean;
    failed?: boolean;
    selectedId?: DsrRow['id'] | null;
    onSelect?: (row: DsrRow) => void;
    isMobile?: boolean;
    testId?: string;
}

export default function DsrTable({
    rows,
    loading = false,
    failed = false,
    selectedId = null,
    onSelect,
    isMobile = false,
    testId = 'dsr-table',
}: DsrTableProps) {
    const { t, resolvedLocale, locale } = useTranslation();
    const lang = resolvedLocale || locale;
    const now = useNow(60_000);
    const columns = useMemo((): TableColumn[] => DSR_COLUMNS.map(c => ({
        id: c.id,
        width: c.width,
        ariaSort: c.ariaSort,
        label: c.ariaSort ? <>{t(c.labelKey, c.en)} <span aria-hidden="true">↓</span></> : t(c.labelKey, c.en),
    })), [t]);

    const renderRow = (row: DsrRow, ctx: DataTableContext): ReactNode => {
        const closed = isClosed(row);
        const state = stateOf(row);
        const selected = selectedId !== null && String(selectedId) === String(row.id);
        return (
            <TableRow
                key={row.id}
                columns={ctx.columns}
                selected={selected}
                accent={accentOf(row, now)}
                onClick={onSelect ? () => onSelect(row) : undefined}
                className={closed ? 'text-[var(--ui-text-subtle)]' : ''}
                testId={`${testId}-row-${row.id}`}
            >
                <TableCell column={columns[0]}>
                    <DeadlineClock variant="row" {...clockPropsOf(row)} testId={`${testId}-clock-${row.id}`} />
                </TableCell>
                <TableCell column={columns[1]}><RequestLines row={row} closed={closed} t={t} /></TableCell>
                <TableCell column={columns[2]}>
                    <span className={closed ? '' : 'text-[var(--ui-text-muted)]'}>{formatReceived(t, receivedAtOf(row), now, lang)}</span>
                </TableCell>
                <TableCell column={columns[3]}>
                    <ChannelLabel channel={channelOf(row)} className={closed ? '' : 'text-[var(--ui-text-muted)]'} />
                </TableCell>
                <TableCell column={columns[4]}><DsrStatePill state={state} testId={`${testId}-state-${row.id}`} /></TableCell>
            </TableRow>
        );
    };

    const renderCard = (row: DsrRow): ReactNode => {
        const closed = isClosed(row);
        const selected = selectedId !== null && String(selectedId) === String(row.id);
        return (
            <button
                type="button"
                onClick={onSelect ? () => onSelect(row) : undefined}
                aria-selected={selected || undefined}
                className={cx('w-full text-left grid grid-cols-[1fr_104px] gap-3 items-center px-4 py-3 border-b border-[var(--ui-border)] hover:bg-[var(--ui-bg-hover)]', TEXT_MD, FOCUS_RING, selected && 'bg-[var(--ui-bg-subtle)] shadow-[inset_3px_0_0_var(--kind-compliance)]', closed && 'text-[var(--ui-text-subtle)]')}
                data-testid={`${testId}-card-${row.id}`}
            >
                <div className="min-w-0 flex flex-col gap-1">
                    <RequestLines row={row} closed={closed} t={t} />
                    <div className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--ui-text-subtle)]', TEXT_XS)}>
                        <span className="whitespace-nowrap">{formatReceived(t, receivedAtOf(row), now, lang)}</span>
                        <ChannelLabel channel={channelOf(row)} />
                        <DsrStatePill state={stateOf(row)} testId={`${testId}-state-${row.id}`} />
                    </div>
                </div>
                <DeadlineClock variant="row" {...clockPropsOf(row)} testId={`${testId}-clock-${row.id}`} />
            </button>
        );
    };

    // DataTable wraps `empty` in its own `<testId>-empty` box; these ids name the text inside it.
    const empty = failed
        ? <div className={cx('text-center text-[var(--ui-text-muted)]', TEXT_MD)} data-testid={`${testId}-failed-text`}>{t('compliance.dsr_load_failed', 'The requests could not be read.')}</div>
        : <div className={cx('text-center text-[var(--ui-text-muted)]', TEXT_MD)} data-testid={`${testId}-empty-text`}>{t('compliance.dsr_empty', 'No data-subject requests received.')}</div>;

    return (
        <DataTable
            columns={columns}
            rows={failed ? [] : (rows || [])}
            loading={loading}
            renderRow={renderRow}
            renderCard={renderCard}
            isMobile={isMobile}
            empty={empty}
            ariaLabel={t('compliance.tab_dsr_requests', 'Requests')}
            testId={testId}
        />
    );
}
