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

/** Per column of the file: the field it lands in, or that it is not imported, and the values that will not fit. */
function FitList({ sample }: { sample: FileSample }) {
    const { t } = useTranslation();
    return (
        <ul className="flex flex-col gap-0.5 text-xs">
            {(sample.fit || []).map((f, i) => (
                <li key={i} className={f.field && !f.misfits ? 'text-[var(--text-secondary)]' : 'text-[var(--warning)]'}>
                    {f.field
                        ? t('studio_mail_import.fit_lands', '“{column}” goes into {field}', { column: f.column, field: f.fieldName || f.field })
                        : t('studio_mail_import.fit_none', '“{column}” matches no field and is not imported', { column: f.column })}
                    {f.field && f.misfits ? ` — ${t('studio_mail_import.fit_misfits', '{n} values do not fit and stay empty', { n: f.misfits })}` : ''}
                </li>
            ))}
        </ul>
    );
}

/** Where the file came from, which sheet, and which row holds the column names. */
function SampleHeader({ sample, onSheet, disabled }: { sample: FileSample; onSheet: (sheet: string) => void; disabled?: boolean }) {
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
            {sample.headerRow ? (
                <p className="text-xs text-[var(--text-secondary)]">
                    {sample.detectedHeaderRow
                        ? t('studio_mail_import.header_found', 'The column names are on row {n} (found by looking at the file).', { n: sample.headerRow })
                        : t('studio_mail_import.header_set', 'The column names are on row {n}.', { n: sample.headerRow })}
                </p>
            ) : null}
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
    disabled?: boolean;
}

/** The request: the file sample of the saved connector, with the settings being edited. */
function useFileSample(connector: Connector, table: ModelTable | null, appId: string | null) {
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

type ResultProps = {
    sample: FileSample; table: ModelTable | null; tables: ModelTable[]; onSheet: (sheet: string) => void; onCreateTable?: FileSamplePanelProps['onCreateTable'];
    keyField?: string | null; onUseKey?: FileSamplePanelProps['onUseKey']; disabled?: boolean;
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
function SampleResult({ sample, table, tables, onSheet, onCreateTable, keyField, onUseKey, disabled }: ResultProps) {
    const { t } = useTranslation();
    const [making, setMaking] = useState(false);
    if (!sample.file) return <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.no_matching_file', 'No attached file in the recent mail matches these settings.')}</p>;
    const canMake = !!sample.header?.length && !table && !!onCreateTable;
    return (
        <>
            <SampleHeader sample={sample} onSheet={onSheet} disabled={disabled} />
            {sample.problem ? <p className="text-xs text-[var(--warning)]">{sample.problem.message}</p> : null}
            {sample.header?.length ? <SampleGrid sample={sample} /> : null}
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
 * checks as on import, with its mail, worksheets, header row and first rows; how it fits the chosen
 * table, or "Create a table from this file" while there is none. Nothing is written.
 */
export default function FileSamplePanel({ connector, setting, table, tables, appId, saved = true, onSave, onSheet, onCreateTable, onUseKey, disabled }: FileSamplePanelProps) {
    const { t } = useTranslation();
    const { state, fetchSample } = useFileSample(connector, table, appId);
    const run = () => runWithSave({ dirty: !saved, onSave, action: () => fetchSample(setting) });
    const pickSheet = (sheet: string) => { onSheet(sheet); void fetchSample({ ...setting, sheet }); };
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
                    keyField={proposedKeyField(state.sample, table, setting.columns)} onUseKey={onUseKey} disabled={disabled} />
            ) : null}
        </div>
    );
}
