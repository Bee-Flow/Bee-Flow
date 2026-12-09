import { FileSearch, Loader2, Table2 } from 'lucide-react';
import { useState } from 'react';
import { apiJson } from '@/api/typedRequest';
import { RefusedError, errorBody } from '@/api/mutate';
import useTranslation from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import type { ModelTable } from '../../tables/tablesManagerModel';
import { runWithSave, saveFirstLabel } from '../saveGate';
import MailboxFailureNote from './MailboxFailureNote';
import TableProposalEditor from './TableProposalEditor';
import { INPUT, LABEL, testFailureMessage } from './connectorModel';
import type { Connector } from './connectorModel';
import { technicalCode } from './mailboxErrors';
import { proposedKeyField, sampleRequest } from './mailboxFileSample';
import type { FileSample } from './mailboxFileSample';
import type { FileImportSetting } from './mailboxFileImport';

type State = { status: 'running' } | { status: 'done'; sample: FileSample } | { status: 'error'; message: string; technical: string | null } | null;

/** The first rows of the file as a grid. */
function SampleGrid({ sample }: { sample: FileSample }) {
    const header = sample.header || [];
    return (
        <div className="max-h-64 overflow-auto rounded-md border border-[var(--border-default)]">
            <table className="w-full text-left text-xs">
                <thead><tr>{header.map((h, i) => <th key={i} className="whitespace-nowrap px-2 py-1 font-medium text-[var(--text-secondary)]">{h}</th>)}</tr></thead>
                <tbody>
                    {(sample.rows || []).map((r, i) => (
                        <tr key={i} className="border-t border-[var(--border-default)]">
                            {header.map((_, j) => <td key={j} className="whitespace-nowrap px-2 py-1 text-[var(--text-primary)]">{r[j]}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/**
 * How the file fits the table, said only where something needs a look: a column no field takes,
 * and values that will not fit their field. The column list of the import shows the rest.
 */
function FitList({ sample }: { sample: FileSample }) {
    const { t } = useTranslation();
    const fit = sample.fit || [];
    const loose = fit.filter((f) => !f.field).map((f) => f.column);
    const misfits = fit.filter((f) => f.field && f.misfits);
    if (!loose.length && !misfits.length) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.fit_all', 'Every column of the file has a field in the table.')}</p>;
    }
    return (
        <ul className="flex flex-col gap-0.5 text-xs text-[var(--warning)]">
            {loose.length ? <li>{t('studio_mail_import.fit_loose', 'Not imported, no field takes them: {columns}', { columns: loose.join(', ') })}</li> : null}
            {misfits.map((f) => (
                <li key={f.column}>
                    {t('studio_mail_import.fit_misfit', '“{column}” goes into {field}, but {n} values do not fit and stay empty', { column: f.column, field: f.fieldName || f.field || '', n: f.misfits })}
                </li>
            ))}
        </ul>
    );
}

/** The grid shows while the file has columns; with a filter that keeps no rows, the note says so instead. */
function gridShown(sample: FileSample): boolean {
    return !!sample.header?.length && (!!sample.rows?.length || !sample.filter);
}

/** With a row filter: how many of the rows read pass it (the grid shows those), or why it cannot run. */
function FilterNote({ sample }: { sample: FileSample }) {
    const { t } = useTranslation();
    const f = sample.filter;
    if (!f) return null;
    if ('problem' in f) {
        return <p className="text-xs text-[var(--warning)]">{t('studio_mail_import.sample_filter_problem', 'The row filter cannot run, so every row is shown: {problem}', { problem: f.problem })}</p>;
    }
    return (
        <p className="text-xs text-[var(--text-secondary)]" data-testid="sample-filter-note">
            {f.kept
                ? t('studio_mail_import.sample_filter_kept', '{kept} of the first {read} rows pass the row filter; only those are shown.', { kept: f.kept.toLocaleString(), read: f.read.toLocaleString() })
                : t('studio_mail_import.sample_filter_none', 'None of the first {read} rows pass the row filter.', { read: f.read.toLocaleString() })}
        </p>
    );
}

/** Whether the file shown is in the table already; said only when the server knows. */
function ImportedNote({ sample, table }: { sample: FileSample; table: ModelTable | null }) {
    const { t } = useTranslation();
    if (!table || typeof sample.alreadyImported !== 'boolean') return null;
    return (
        <p className="text-xs text-[var(--text-secondary)]">
            {sample.alreadyImported
                ? t('studio_mail_import.sample_imported', 'This file is in the table already.')
                : t('studio_mail_import.sample_not_imported', 'This file is not in the table yet. “Import the newest file now” brings it in.')}
        </p>
    );
}

/**
 * The row the column names are on. Looking at the file finds it, the import itself reads row 1
 * unless the setting says otherwise: a row found further down is offered to the setting.
 */
function HeaderRowNote({ sample, onHeaderRow, disabled }: { sample: FileSample; onHeaderRow?: ((row: number) => void) | null; disabled?: boolean }) {
    const { t } = useTranslation();
    if (!sample.headerRow) return null;
    if (!sample.detectedHeaderRow) return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.header_set', 'The column names are on row {n}.', { n: sample.headerRow })}</p>;
    const row = sample.headerRow;
    if (row === 1 || !onHeaderRow) return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.header_found', 'The column names are on row {n} (found by looking at the file).', { n: row })}</p>;
    return (
        <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--warning)]">
            {t('studio_mail_import.header_found_other', 'The column names seem to be on row {n}, but the import reads them from row 1.', { n: row })}
            <button type="button" onClick={() => onHeaderRow(row)} disabled={disabled} className="rounded-md border border-[var(--border-default)] px-2 py-0.5 text-xs text-[var(--text-primary)]">
                {t('studio_mail_import.header_use', 'Use row {n}', { n: row })}
            </button>
        </p>
    );
}

/** Where the file came from, which sheet, and which row holds the column names. */
function SampleHeader({ sample, onSheet, onHeaderRow, disabled }: { sample: FileSample; onSheet: (sheet: string) => void; onHeaderRow?: ((row: number) => void) | null; disabled?: boolean }) {
    const { t } = useTranslation();
    const received = sample.message?.receivedAt ? new Date(sample.message.receivedAt).toLocaleDateString() : '';
    return (
        <div className="flex flex-col gap-1.5">
            <p className="text-xs text-[var(--text-primary)]">
                <span className="font-medium">{sample.file?.name}</span>
                {' '}
                <span className="text-[var(--text-secondary)]">
                    {t('studio_mail_import.sample_from_mail', 'from “{subject}” ({from}, {date})', { subject: sample.message?.subject || '', from: sample.message?.from || '', date: received })}
                </span>
            </p>
            {(sample.sheets || []).length > 1 ? (
                <label className="flex items-center gap-2">
                    <span className={LABEL}>{t('studio_mail_import.sample_sheet', 'Worksheet')}</span>
                    <select className={`${INPUT} w-48`} value={sample.sheet || ''} disabled={disabled} onChange={(e) => onSheet(e.target.value)}
                        aria-label={t('studio_mail_import.sample_sheet', 'Worksheet')}>
                        {(sample.sheets || []).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                </label>
            ) : null}
            <HeaderRowNote sample={sample} onHeaderRow={onHeaderRow} disabled={disabled} />
        </div>
    );
}

interface FileSamplePanelProps {
    connector: Connector;
    setting: FileImportSetting;
    /** The table the rows go into; null while there is none. */
    table: ModelTable | null;
    tables: ModelTable[];
    appId: string | null;
    saved?: boolean;
    onSave?: (() => unknown) | null;
    /** Picks a worksheet in the setting (the sample is read again with it). */
    onSheet: (sheet: string) => void;
    /** Adds a table made from the file and points the import at it. */
    onCreateTable?: ((table: ModelTable, columns: Record<string, string>) => void) | null;
    /** Takes the proposed key as the field rows are matched on; null while a match is set. */
    onUseKey?: ((field: string) => void) | null;
    /** Takes the header row the sample found as the import's header row. */
    onHeaderRow?: ((row: number) => void) | null;
    /** The sample held by the caller (useFileSample), when it shows the file elsewhere too; else the panel holds its own. */
    sample?: FileSampleControl | null;
    disabled?: boolean;
}

/** The request: the file sample of the saved connector, with the settings being edited. */
export function useFileSample(connector: Connector, table: ModelTable | null, appId: string | null) {
    const { t } = useTranslation();
    const [state, setState] = useState<State>(null);
    const fetchSample = async (setting: FileImportSetting) => {
        setState({ status: 'running' });
        try {
            const sample: FileSample = await apiJson('POST /api/studio-apps/{id}/data/connectors/{connectorId}/file-sample', {
                params: { id: appId as string, connectorId: connector.id }, body: sampleRequest(setting, table),
            });
            setState({ status: 'done', sample: sample || {} });
        } catch (e) {
            if (e instanceof RefusedError) { const body = errorBody(e); setState({ status: 'error', message: testFailureMessage(e.status, body, t), technical: technicalCode(body) }); return; }
            setState({ status: 'error', message: messageOf(e, t('studio_apps_bi.sync.err_unreachable', 'Could not reach the server.')), technical: null });
        }
    };
    return { state, fetchSample };
}

type FileSampleControl = ReturnType<typeof useFileSample>;

type ResultProps = {
    sample: FileSample; table: ModelTable | null; tables: ModelTable[]; onSheet: (sheet: string) => void; onCreateTable?: FileSamplePanelProps['onCreateTable'];
    keyField?: string | null; onUseKey?: FileSamplePanelProps['onUseKey']; onHeaderRow?: FileSamplePanelProps['onHeaderRow']; disabled?: boolean;
};

/** The proposal for the field rows are matched on, with the button that takes it. */
function KeyProposal({ sample, keyField, onUseKey, disabled }: { sample: FileSample; keyField?: string | null; onUseKey?: FileSamplePanelProps['onUseKey']; disabled?: boolean }) {
    const { t } = useTranslation();
    if (!keyField || !onUseKey || !sample.proposedKey) return null;
    return (
        <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            {t('studio_mail_import.key_proposal', 'Proposal: match rows on “{column}”. It is filled and different in every row read so far.', { column: sample.proposedKey.column })}
            <button type="button" onClick={() => onUseKey(keyField)} disabled={disabled} className="rounded-md border border-[var(--border-default)] px-2 py-0.5 text-xs text-[var(--text-primary)]">
                {t('studio_mail_import.key_proposal_use', 'Use it')}
            </button>
        </p>
    );
}

/** What the sample shows: the file, the grid, the fit, and the way to a table made from it. */
function SampleResult({ sample, table, tables, onSheet, onCreateTable, keyField, onUseKey, onHeaderRow, disabled }: ResultProps) {
    const { t } = useTranslation();
    const [making, setMaking] = useState(false);
    if (!sample.file) return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.no_matching_file', 'No attached file in the recent mail matches these settings.')}</p>;
    const canMake = !!sample.header?.length && !table && !!onCreateTable;
    return (
        <>
            <SampleHeader sample={sample} onSheet={onSheet} onHeaderRow={onHeaderRow} disabled={disabled} />
            <ImportedNote sample={sample} table={table} />
            <FilterNote sample={sample} />
            {sample.problem ? <p className="text-xs text-[var(--warning)]">{sample.problem.message}</p> : null}
            {gridShown(sample) ? <SampleGrid sample={sample} /> : null}
            {sample.fit?.length ? <FitList sample={sample} /> : null}
            <KeyProposal sample={sample} keyField={keyField} onUseKey={onUseKey} disabled={disabled} />
            {canMake && !making ? (
                <button type="button" onClick={() => setMaking(true)} disabled={disabled}
                    className="inline-flex w-fit items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]">
                    <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('studio_mail_import.create_from_file', 'Create a table from this file')}
                </button>
            ) : null}
            {canMake && making && onCreateTable ? (
                <TableProposalEditor sample={sample} tables={tables} disabled={disabled}
                    onCancel={() => setMaking(false)}
                    onConfirm={(newTable, columns) => { setMaking(false); onCreateTable(newTable, columns); }} />
            ) : null}
        </>
    );
}

/**
 * "Show the newest file": the newest attached file that matches the import, read after the same
 * checks as on import, with its mail, worksheets, header row and first rows (with a row filter, the
 * first rows it keeps); how it fits the chosen
 * table, or "Create a table from this file" while there is none. Nothing is written.
 */
export default function FileSamplePanel({ connector, setting, table, tables, appId, saved = true, onSave, onSheet, onCreateTable, onUseKey, onHeaderRow, sample = null, disabled }: FileSamplePanelProps) {
    const { t } = useTranslation();
    const own = useFileSample(connector, table, appId);
    const { state, fetchSample } = sample || own;
    const run = () => runWithSave({ dirty: !saved, onSave, action: () => fetchSample(setting) });
    const pickSheet = (sheet: string) => { onSheet(sheet); void fetchSample({ ...setting, sheet }); };
    const takeHeaderRow = onHeaderRow ? (row: number) => { onHeaderRow(row); void fetchSample({ ...setting, headerRow: row }); } : null;
    const running = state?.status === 'running';
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
                <button type="button" onClick={run} disabled={disabled || !appId || running}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] disabled:opacity-50">
                    {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />}
                    {saveFirstLabel(t('studio_mail_import.show_file', 'Show the newest file'), !saved, t)}
                </button>
                <span className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.show_file_hint', 'The newest attached file that matches, with its first rows. Nothing is written.')}</span>
            </div>
            {state?.status === 'error' ? <MailboxFailureNote message={state.message} technical={state.technical} /> : null}
            {state?.status === 'done' ? (
                <SampleResult sample={state.sample} table={table} tables={tables} onSheet={pickSheet} onCreateTable={onCreateTable}
                    keyField={proposedKeyField(state.sample, table, setting.columns)} onUseKey={onUseKey} onHeaderRow={takeHeaderRow} disabled={disabled} />
            ) : null}
        </div>
    );
}
