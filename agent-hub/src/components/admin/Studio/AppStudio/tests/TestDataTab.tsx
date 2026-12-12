/**
 * The test data of an app, in the Tests view (a sub-tab next to the tests): per table the rows its
 * tests start from, edited in a grid, and the personas a test acts as (PersonasPanel). Edge rows
 * are proposed from the data model and kept only when the person saves. Everything here lives in the
 * app's test copy: the real rows are never touched, which the tab says once at the top.
 */
import { Plus, Table2, Trash2, Wand2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { IconButton } from '@/ui/IconButton';
import { ListRow } from '@/ui/ListRow';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { Tag } from '@/ui/Tag';
import PersonasPanel from './PersonasPanel';
import { testErrorText } from './actionWords';
import type { TestDataApi, TestDataField, TestDataTable, TestRow } from './testDataApi';
import { cellText, cellValue, choicesOf, testDataApi, useSaveTestData, useTestData } from './testDataApi';

export interface TestDataTabProps {
    appId: string;
    disabled?: boolean;
    api?: TestDataApi;
}

const PERSONAS = '__personas';

export default function TestDataTab({ appId, disabled = false, api = testDataApi }: TestDataTabProps) {
    const { t } = useTranslation();
    const q = useTestData(api, appId);
    const [chosen, setChosen] = useState<string | null>(null);
    const data = q.data;
    const tableId = chosen ?? data?.tables[0]?.id ?? PERSONAS;

    if (q.isLoading) return <p className="p-3 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.loading', 'Loading…')}</p>;
    if (!data) return <p className="p-3 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.data_unreadable', 'The test data could not be read.')}</p>;
    const table = data.tables.find((x) => x.id === tableId) ?? null;
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2" data-testid="test-data-tab">
            <p className="px-1 text-sm text-[var(--ui-text-muted)]">{t('studio_tests.data_intro', 'Test data is only used in the test copy of this app: the tests start from these rows and act as these personas, and the real rows are never touched.')}</p>
            <div className="flex min-h-0 flex-1 gap-3">
                <nav className="flex w-48 shrink-0 flex-col gap-0.5" aria-label={t('studio_tests.data_tables', 'Tables')}>
                    {data.tables.map((x) => (
                        <ListRow key={x.id} selected={x.id === tableId} onOpen={() => setChosen(x.id)} title={x.name} meta={String(x.rows.length)} />
                    ))}
                    <ListRow selected={tableId === PERSONAS} onOpen={() => setChosen(PERSONAS)} title={t('studio_tests.personas', 'Personas')} meta={String(data.personas.length)} />
                    <p className="mt-2 px-2 text-xs text-[var(--ui-text-muted)]">{t('studio_tests.data_count', '{rows} of {max} rows', { rows: data.rows, max: data.maxRows || '∞' })}</p>
                </nav>
                <div className="min-w-0 flex-1 overflow-auto">
                    {tableId === PERSONAS
                        ? <PersonasPanel appId={appId} data={data} api={api} disabled={disabled} />
                        : table ? <TableRows key={table.id} appId={appId} table={table} api={api} disabled={disabled} /> : null}
                </div>
            </div>
        </div>
    );
}

/** One cell: a choice, a yes/no or text (a number, a date or a relative date such as @today+3d). */
function Cell({ field, value, onChange, disabled }: { field: TestDataField; value: unknown; onChange: (v: unknown) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const label = field.name;
    if (field.type === 'bool') return <Checkbox aria-label={label} checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
    const choices = field.type === 'select' ? choicesOf(field) : [];
    if (choices.length) {
        return (
            <Select aria-label={label} value={cellText(value)} disabled={disabled} wrapperClassName="w-full min-w-[9rem]" onChange={(e) => onChange(e.target.value || null)}>
                <option value="">{t('studio_tests.data_empty', '(empty)')}</option>
                {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
        );
    }
    const date = field.type === 'date' || field.type === 'datetime';
    return (
        <TextField
            aria-label={label} value={cellText(value)} disabled={disabled} className="w-full min-w-[8rem]"
            placeholder={date ? t('studio_tests.data_date_hint', 'a date, or @today+3d') : field.type === 'relation' ? t('studio_tests.data_relation_hint', 'the row name of a row') : undefined}
            onChange={(e) => onChange(cellValue(field, e.target.value))}
        />
    );
}

/** The fields a row of test data can be given: the app fills the others itself. */
const GIVEN_TYPES = (f: TestDataField) => !['computed', 'autonumber', 'lookup', 'rollup'].includes(f.type);

function TableRows({ appId, table, api, disabled }: { appId: string; table: TestDataTable; api: TestDataApi; disabled: boolean }) {
    const { t } = useTranslation();
    const save = useSaveTestData(api, appId);
    // The person's edits; none: the rows as stored.
    const [edits, setEdits] = useState<TestRow[] | null>(null);
    const [proposing, setProposing] = useState(false);
    const rows = edits ?? table.rows;
    const dirty = edits !== null;
    const fields = useMemo(() => table.fields.filter(GIVEN_TYPES), [table.fields]);
    const change = (next: TestRow[]) => setEdits(next);
    const setCell = (i: number, key: string, v: unknown) => change(rows.map((r, n) => (n === i ? { ...r, [key]: v } : r)));
    const propose = async () => {
        setProposing(true);
        try {
            const out = await api.propose(appId, table.id);
            const edge = out.tables[0]?.edgeRows ?? [];
            const taken = new Set(rows.map((r) => r.$key));
            change([...rows, ...edge.filter((r) => !taken.has(r.$key))]);
        } catch (e) {
            toast.error(testErrorText(e, t, t('studio_tests.data_propose_failed', 'No rows could be proposed.')));
        } finally {
            setProposing(false);
        }
    };
    const onSave = () => save.mutate({ tables: { [table.id]: rows } }, {
        onSuccess: () => { setEdits(null); toast.success(t('studio_tests.data_saved', 'Test data saved: {n} rows of {table}.', { n: rows.length, table: table.name })); },
        onError: (e) => toast.error(testErrorText(e, t, t('studio_tests.data_save_failed', 'The test data could not be saved.'))),
    });
    return (
        <section className="flex flex-col gap-2" aria-label={table.name}>
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">{table.name}</h3>
                {dirty ? <Tag label={t('studio_tests.data_unsaved', 'Not saved yet')} /> : null}
                <div className="ml-auto flex gap-2">
                    <Button size="sm" variant="secondary" icon={Wand2} disabled={disabled || proposing} onClick={propose}>{t('studio_tests.data_propose', 'Suggest edge rows')}</Button>
                    <Button size="sm" variant="secondary" icon={Plus} disabled={disabled} onClick={() => change([...rows, {}])}>{t('studio_tests.data_add_row', 'Add row')}</Button>
                    <Button size="sm" variant="primary" disabled={disabled || !dirty || save.isPending} onClick={onSave}>{t('studio_tests.data_save', 'Save')}</Button>
                </div>
            </div>
            {rows.length ? (
                <table className="w-full border-collapse text-sm">
                    <thead>
                        <tr className="text-left text-xs text-[var(--ui-text-muted)]">
                            <th className="px-1 py-1 font-medium">{t('studio_tests.data_row_name', 'Row name')}</th>
                            {fields.map((f) => <th key={f.key} className="px-1 py-1 font-medium">{f.name}</th>)}
                            <th className="w-8" />
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, i) => (
                            <tr key={i} className="border-t border-[var(--ui-border)]">
                                <td className="px-1 py-1"><TextField aria-label={t('studio_tests.data_row_name', 'Row name')} value={row.$key ?? ''} disabled={disabled} className="w-24" onChange={(e) => setCell(i, '$key', e.target.value || undefined)} /></td>
                                {fields.map((f) => <td key={f.key} className="px-1 py-1"><Cell field={f} value={row[f.key]} disabled={disabled} onChange={(v) => setCell(i, f.key, v)} /></td>)}
                                <td className="px-1 py-1"><IconButton icon={Trash2} label={t('studio_tests.data_remove_row', 'Remove row')} disabled={disabled} onClick={() => change(rows.filter((_, n) => n !== i))} /></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            ) : (
                <EmptyState icon={Table2} title={t('studio_tests.data_none', 'No test rows in this table yet')} message={t('studio_tests.data_none_hint', 'Suggest edge rows from its fields, or add rows by hand.')} />
            )}
        </section>
    );
}

;
