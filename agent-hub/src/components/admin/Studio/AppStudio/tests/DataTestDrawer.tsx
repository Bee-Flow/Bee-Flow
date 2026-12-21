/**
 * The data tests of the Tests view (server appStudio/appTests/kinds/{load,recipe,measure}.mts): the
 * drawer of a new test of a source's load, of a model table's recipe or of a measure, and the form of
 * a saved one inside the test's own drawer (TestDetail.tsx). Rows are typed into grids: the rows a
 * test is given (test data, never a real fetch) and the rows it expects.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import type { DataInfo, TestsApi } from './testsApi';
import { useSaveTest } from './testsApi';
import { FormError, IntentField, NameField } from './TestFields';
import { CountField, OrderedField, QuestionFields, RowsGrid, TargetField, TotalsField } from './DataTestFields';
import { badCount, emptyForm, expectedColumnsOf, formOf, givenTablesOf, specOf, targetsOf } from './dataTestForm';
import type { DataForm, DataKind } from './dataTestForm';
import { testErrorText } from './actionWords';
import { readSpec, specText } from './testsModel';
import { noticeOfSave, useGuardedClose } from './testDrawerParts';

/** What each kind checks, in a sentence. */
function useCovers(kind: DataKind): string {
    const { t } = useTranslation();
    if (kind === 'load') return t('studio_tests.what_a_load_test_covers', 'A load test gives a source a few rows, as test data, and checks what its load makes of them: how many rows are written, which are turned away and what the table holds afterwards. No source is contacted.');
    if (kind === 'recipe') return t('studio_tests.what_a_recipe_test_covers', 'A recipe test gives the raw tables a recipe reads a few rows, as test data, and checks the rows the model table gets from them. Nothing of the app\'s own rows is read.');
    return t('studio_tests.what_a_measure_test_covers', 'A measure test works out a measure on the test data and compares it with the number you worked out by hand, for the persona you choose.');
}

interface BodyProps { kind: DataKind; form: DataForm; data: DataInfo | undefined; disabled: boolean; onChange: (form: DataForm) => void; newTest?: boolean }

/** The grids and counts of a test of `kind`, over the form the drawer keeps. */
function DataFormBody({ kind, form, data, disabled, onChange, newTest = false }: BodyProps) {
    const { t } = useTranslation();
    const set = (patch: Partial<DataForm>) => onChange({ ...form, ...patch });
    const keyLabel = t('studio_tests.load_key_column', 'Key');
    const tables = givenTablesOf(kind, form.target, data);
    const expectedColumns = expectedColumnsOf(kind, form.target, data, form.splitBy, keyLabel);
    const measureFields = kind === 'measure' ? data?.measures.find((m) => m.key === form.target)?.fields ?? [] : [];
    const targetLabel = { load: t('studio_tests.field_source', 'Source'), recipe: t('studio_tests.field_table', 'Model table'), measure: t('studio_tests.field_measure', 'Measure') }[kind];
    return (
        <>
            {newTest ? (
                <TargetField
                    label={targetLabel} value={form.target} options={targetsOf(kind, data)} disabled={disabled}
                    onChange={(target) => onChange(emptyForm(kind, target, data))}
                />
            ) : null}
            {kind === 'measure' ? <QuestionFields as={form.as} splitBy={form.splitBy} hidden={form.hidden} fields={measureFields} disabled={disabled} onAs={(as) => set({ as })} onSplit={(splitBy) => set({ splitBy, expected: [[]] })} onHidden={(hidden) => set({ hidden })} /> : null}
            {tables.map((table) => (
                <RowsGrid
                    key={table.key} testId={`given-${table.key}`} columns={table.fields} rows={form.given[table.key] ?? []} disabled={disabled}
                    label={kind === 'load' ? t('studio_tests.load_given', 'Rows the source gives') : t('studio_tests.rows_given', 'Rows given to {table}', { table: table.name })}
                    help={kind === 'measure' ? t('studio_tests.measure_given_help', 'These rows are added to the test data for this test only.') : undefined}
                    onChange={(rows) => set({ given: { ...form.given, [table.key]: rows } })}
                />
            ))}
            {kind === 'load' ? (
                <div className="flex flex-wrap gap-4">
                    <CountField label={t('studio_tests.load_inserted_count', 'Rows written')} value={form.inserted} disabled={disabled} onChange={(inserted) => set({ inserted })} />
                    <CountField label={t('studio_tests.load_rejected_count', 'Rows turned away')} value={form.rejected} disabled={disabled} onChange={(rejected) => set({ rejected })} />
                </div>
            ) : null}
            {kind === 'recipe' ? <CountField label={t('studio_tests.recipe_count', 'Rows in the result')} value={form.count} disabled={disabled} onChange={(count) => set({ count })} help={t('studio_tests.recipe_count_help', 'A join that repeats rows makes this number too large.')} /> : null}
            <RowsGrid
                testId="expected-rows" columns={expectedColumns} rows={form.expected} disabled={disabled}
                label={kind === 'load' ? t('studio_tests.load_expected', 'Rows the table must hold') : t('studio_tests.rows_expected', 'Rows it must give')}
                help={t('studio_tests.rows_expected_help', 'A box left empty is not compared. Rows are matched in any order unless you say the order counts.')}
                onChange={(expected) => set({ expected })}
            />
            <OrderedField checked={form.ordered} disabled={disabled} onChange={(ordered) => set({ ordered })} />
            {kind === 'recipe' ? <TotalsField totals={form.totals} fields={expectedColumns} disabled={disabled} onChange={(totals) => set({ totals })} /> : null}
        </>
    );
}

interface NewProps {
    api: TestsApi; appId: string; data: DataInfo | undefined; initial: DataKind; disabled: boolean;
    onClose: () => void; onCreated: (testId: string) => void;
    /** The kind choice above the form; the drawer is made anew (a key) when the kind changes. */
    kindField?: ReactNode;
}

export function NewDataTestDrawer({ api, appId, data, initial, disabled, onClose, onCreated, kindField }: NewProps) {
    const { t } = useTranslation();
    const save = useSaveTest(api, appId);
    const kind = initial;
    const first = targetsOf(kind, data)[0]?.key ?? '';
    const [form, setForm] = useState<DataForm>(() => emptyForm(kind, first, data));
    const [name, setName] = useState('');
    const [intent, setIntent] = useState('');
    const [error, setError] = useState<string | null>(null);
    const covers = useCovers(kind);
    const submit = () => {
        if (badCount(form)) return setError(t('studio_tests.count_invalid', 'A count is a whole number, or empty.'));
        setError(null);
        const said = intent.trim();
        const targetKey = { load: 'source', recipe: 'table', measure: 'measure' }[kind];
        const spec = specOf(kind, {}, form, data, t('studio_tests.load_key_column', 'Key'));
        save.mutate({ testId: null, write: { kind, target: { [targetKey]: form.target }, name: name.trim(), spec, intent: said || null, ...(said ? { confirm: true } : {}) } }, {
            onSuccess: (saved) => { noticeOfSave(saved, t('studio_tests.saved', 'Saved')); onCreated(saved.test.id); },
            onError: (e) => setError(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    const touched = !!name.trim() || !!intent.trim() || form.expected.some((r) => r.some(Boolean)) || Object.values(form.given).some((rows) => rows.some((r) => r.some(Boolean)));
    const guard = useGuardedClose(touched, onClose);
    const title = { load: t('studio_tests.add_title_load', 'A new test of a load'), recipe: t('studio_tests.add_title_recipe', 'A new test of a recipe'), measure: t('studio_tests.add_title_measure', 'A new test of a measure') }[kind];
    return (
        <Drawer
            open size="wide" onClose={guard.close} title={title}
            footer={<Button variant="primary" onClick={submit} busy={save.isPending} disabled={disabled || !form.target || !name.trim()}>{t('studio_tests.save', 'Save')}</Button>}
        >
            <div className="flex flex-col gap-4" data-testid={`test-detail-new-${kind}`}>
                {kindField}
                <p className="text-xs text-[var(--ui-text-muted)]">{covers}</p>
                <NameField value={name} disabled={disabled} onChange={setName} />
                <IntentField value={intent} disabled={disabled} onChange={setIntent} />
                <DataFormBody kind={kind} form={form} data={data} disabled={disabled} onChange={setForm} newTest />
                <FormError message={error} />
            </div>
            {guard.dialog}
        </Drawer>
    );
}

/**
 * The form of a saved data test, over the test's JSON text (`text`, the draft the drawer saves): a
 * change in a grid is written into the text at once, and the parts the form does not show stay.
 */
export function SavedDataSpec({ kind, target, text, data, disabled, onChange, onInvalid }: { kind: DataKind; target: string; text: string; data: DataInfo | undefined; disabled?: boolean; onChange: (text: string) => void; onInvalid?: () => void }) {
    const { t } = useTranslation();
    const read = readSpec(text);
    const base = 'error' in read ? {} : read.spec;
    const keyLabel = t('studio_tests.load_key_column', 'Key');
    const [form, setForm] = useState<DataForm>(() => formOf(kind, target, base, data, keyLabel));
    const [error, setError] = useState<string | null>(null);
    const covers = useCovers(kind);
    const change = (next: DataForm) => {
        setForm(next);
        if (badCount(next)) {
            onInvalid?.();
            return setError(t('studio_tests.count_invalid', 'A count is a whole number, or empty.'));
        }
        setError(null);
        onChange(specText(specOf(kind, base, next, data, keyLabel)));
    };
    if (!data) return <p className="text-xs text-[var(--ui-text-muted)]">{t('studio_tests.data_owner_only', 'Only the owner of the app reads and changes this test.')}</p>;
    return (
        <div className="flex flex-col gap-4" data-testid={`saved-${kind}-spec`}>
            <p className="text-xs text-[var(--ui-text-muted)]">{covers}</p>
            <DataFormBody kind={kind} form={form} data={data} disabled={!!disabled} onChange={change} />
            <FormError message={error} />
        </div>
    );
}
