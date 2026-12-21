/**
 * The test itself in the detail panel: a simple form (which values the run starts with, typed or
 * taken from a row of the app, what should be true afterwards, chosen from what this action does,
 * and what each AI step answers) with the JSON view as the advanced option. Both edit the same
 * test: the form reads the JSON text and writes it back (./specForm.ts).
 */
import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select, TextField } from '@/ui/fields';
import { cx } from '@/ui/cx';
import type { ActionInfo } from './testsApi';
import { SpecField } from './TestFields';
import { readSpec, specText } from './testsModel';
import {
    INPUT_WHERE, OPS, duplicateInputs, expectPaths, expectsOf, freshInputName, inputsOf, isSmoke, isUnary, mockOf, stepNumberOf, withExpects, withInputs, withItem, withMock,
} from './specForm';
import { RowPicker } from './RowPicker';
import { opWord, pathLabel } from './specWords';
import type { RowsApi } from './RowPicker';
import type { ExpectRow, InputRow, Spec } from './specForm';

const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const HELP = 'text-xs text-[var(--ui-text-subtle)]';
const TOGGLE = 'text-xs text-[var(--accent-primary)] disabled:opacity-50';
/**
 * One row of the form at the panel's width: two equal columns and the remove button, with what needs
 * room (the value, a path typed by hand) on a line of its own under them, so every control stays
 * readable however narrow the panel is.
 */
const ROW = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2';
const WIDE = 'col-span-3 w-full';
const WHERE_WORDS: Record<string, string> = { form: 'Form field', item: 'Row field', params: 'Parameter', vars: 'Variable', trigger: 'Trigger value' };
const STEP_WORDS: Record<string, string> = {
    ai_generate: 'AI writes', ai_extract: 'AI extracts from a document', kb_query: 'Knowledge base search',
    dataset_query: 'Data query', await_approval: 'Approval', http_request: 'Web request', ai_browse: 'AI looks something up on the web',
};

const OTHER = '__other__';
/** Outcomes of a run that are yes or no. */
const YES_NO_PATHS: ReadonlySet<string> = new Set(['ok', 'stopped']);

/** The first field of the form that no row fills yet: a new value starts as that field. */
function freshFormName(rows: InputRow[], fields: ReadonlyArray<{ name: string }>): string | null {
    const used = new Set(rows.filter((r) => r.where === 'form').map((r) => r.name));
    return fields.find((f) => !used.has(f.name))?.name ?? null;
}

function RowButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
    return <Button size="sm" variant="ghost" icon={X} aria-label={label} title={label} onClick={onClick} disabled={disabled} />;
}

interface InputsSectionProps { spec: Spec; onSpec: (s: Spec) => void; disabled?: boolean; appId?: string; rows?: RowsApi; action?: ActionInfo }

function InputsSection({ spec, onSpec, disabled, appId, rows: rowsApi, action }: InputsSectionProps) {
    const { t } = useTranslation();
    // The fields of the form that sends to this action: offered as names, and a name that is none of them is said.
    const fields = action?.formFields ?? [];
    const listId = useId();
    const unknownField = (r: InputRow) => r.where === 'form' && fields.length > 0 && r.name.trim() !== '' && !fields.some((f) => f.name === r.name.trim());
    // Rows with a name another row of the same place has stay here, unsaved, until the person renames
    // one: the test holds one value per name, and merging them would drop one without a word.
    const basis = JSON.stringify(spec.scope ?? null);
    const [held, setHeld] = useState<{ basis: string; rows: InputRow[] } | null>(null);
    const rows = held && held.basis === basis ? held.rows : inputsOf(spec);
    const duplicates = duplicateInputs(rows);
    const set = (next: InputRow[]) => {
        if (duplicateInputs(next).size) { setHeld({ basis, rows: next }); return; }
        setHeld(null);
        onSpec(withInputs(spec, next));
    };
    const patch = (i: number, p: Partial<InputRow>) => set(rows.map((r, j) => (i === j ? { ...r, ...p } : r)));
    return (
        <section className="flex flex-col gap-1.5" data-testid="spec-inputs">
            <h3 className={LABEL}>{t('studio_tests.form_inputs', 'Input values')}</h3>
            <p className={HELP}>{t('studio_tests.form_inputs_help', 'What the action starts with, as a form or a row would give it.')}</p>
            {rows.map((r, i) => (
                <div key={i} className={ROW} data-testid="spec-input-row">
                    <Select aria-label={t('studio_tests.form_where', 'Where')} wrapperClassName="w-full" value={r.where} disabled={disabled} onChange={(e) => patch(i, { where: e.target.value as InputRow['where'] })}>
                        {INPUT_WHERE.map((w) => <option key={w} value={w}>{t(`studio_tests.form_where_${w}`, WHERE_WORDS[w])}</option>)}
                    </Select>
                    <TextField aria-label={t('studio_tests.field_name', 'Name')} className="w-full" value={r.name} disabled={disabled}
                        list={r.where === 'form' && fields.length ? listId : undefined} onChange={(e) => patch(i, { name: e.target.value })} />
                    <RowButton label={t('studio_tests.form_remove', 'Remove')} disabled={disabled} onClick={() => set(rows.filter((_, j) => j !== i))} />
                    <TextField aria-label={t('studio_tests.form_value', 'Value')} className={WIDE} value={r.value} disabled={disabled} onChange={(e) => patch(i, { value: e.target.value })} />
                    {duplicates.has(i) ? <span role="alert" className={cx(WIDE, 'text-xs text-[var(--ui-danger)]')}>{t('studio_tests.form_duplicate_name', 'Another value here has this name: give each its own name.')}</span> : null}
                    {unknownField(r) ? (
                        <span className={cx(WIDE, 'text-xs text-[var(--ui-danger)]')} data-testid="spec-input-unknown">
                            {t('studio_tests.form_unknown_field', 'The form has no field “{name}”, so the run never reads this value. Its fields: {fields}.', {
                                name: r.name.trim(), fields: fields.map((f) => (f.label === f.name ? f.name : `${f.label} (${f.name})`)).join(', '),
                            })}
                        </span>
                    ) : null}
                </div>
            ))}
            {fields.length ? (
                <datalist id={listId} aria-label={t('studio_tests.form_field_choices', 'Fields of the form')}>
                    {fields.map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}
                </datalist>
            ) : null}
            <div><Button size="sm" icon={Plus} disabled={disabled} onClick={() => set([...rows, { where: 'form', name: freshFormName(rows, fields) ?? freshInputName(rows, 'form'), value: '' }])}>{t('studio_tests.form_add_input', 'Add a value')}</Button></div>
            {appId ? <RowPicker appId={appId} api={rowsApi} disabled={disabled} onPick={(row, fields) => { setHeld(null); onSpec(withItem(spec, row, fields)); }} /> : null}
        </section>
    );
}

/** One check: what to look at (a choice of what this action does, or another path), how, and the value. */
function ExpectRowFields({ row, paths, onPatch, onRemove, disabled }: {
    row: ExpectRow; paths: string[]; onPatch: (p: Partial<ExpectRow>) => void; onRemove: () => void; disabled?: boolean;
}) {
    const { t } = useTranslation();
    const known = paths.includes(row.path);
    return (
        <div className={ROW} data-testid="spec-expect-row">
            <Select aria-label={t('studio_tests.form_path', 'What to check')} wrapperClassName="col-span-2 w-full" value={known ? row.path : OTHER} disabled={disabled} onChange={(e) => onPatch({ path: e.target.value === OTHER ? '' : e.target.value })}>
                {paths.map((p) => <option key={p} value={p}>{pathLabel(t, p)}</option>)}
                <option value={OTHER}>{t('studio_tests.path_other', 'Something else…')}</option>
            </Select>
            <RowButton label={t('studio_tests.form_remove', 'Remove')} disabled={disabled} onClick={onRemove} />
            {known ? null : <TextField aria-label={t('studio_tests.form_path_other', 'The path to check')} className={WIDE} value={row.path} disabled={disabled} onChange={(e) => onPatch({ path: e.target.value })} />}
            <Select aria-label={t('studio_tests.form_op', 'How')} wrapperClassName={isUnary(row.op) ? 'col-span-2 w-full' : 'w-full'} value={row.op} disabled={disabled} onChange={(e) => onPatch({ op: e.target.value })}>
                {OPS.map((op) => <option key={op} value={op}>{opWord(t, op)}</option>)}
            </Select>
            {isUnary(row.op) ? null : (YES_NO_PATHS.has(row.path) && ['true', 'false'].includes(row.value.trim()) ? (
                // A yes-or-no outcome is chosen in words, never typed as "true".
                <Select aria-label={t('studio_tests.form_value', 'Value')} wrapperClassName="w-full" value={row.value.trim()} disabled={disabled} onChange={(e) => onPatch({ value: e.target.value })}>
                    <option value="true">{t('studio_tests.form_yes', 'yes')}</option>
                    <option value="false">{t('studio_tests.form_no', 'no')}</option>
                </Select>
            ) : <TextField aria-label={t('studio_tests.form_value', 'Value')} className="w-full" value={row.value} disabled={disabled} onChange={(e) => onPatch({ value: e.target.value })} />)}
        </div>
    );
}

export function ExpectSection({ spec, onSpec, action, disabled, paths = expectPaths(action) }: { spec: Spec; onSpec: (s: Spec) => void; action?: ActionInfo; disabled?: boolean; paths?: string[] }) {
    const { t } = useTranslation();
    const rows = expectsOf(spec);
    const set = (next: ExpectRow[]) => onSpec(withExpects(spec, next));
    return (
        <section className="flex flex-col gap-1.5" data-testid="spec-expect">
            <h3 className={LABEL}>{t('studio_tests.form_expect', 'What should be true afterwards')}</h3>
            {rows.map((r, i) => (
                <ExpectRowFields
                    key={i} row={r} paths={paths} disabled={disabled}
                    onPatch={(p) => set(rows.map((x, j) => (i === j ? { ...x, ...p } : x)))}
                    onRemove={() => set(rows.filter((_, j) => j !== i))}
                />
            ))}
            <div><Button size="sm" icon={Plus} disabled={disabled} onClick={() => set([...rows, { path: 'ok', op: 'is', value: 'true' }])}>{t('studio_tests.form_add_expect', 'Add a check')}</Button></div>
            {isSmoke(spec) ? <p className="text-xs text-[var(--ui-text-muted)]" data-testid="spec-smoke-hint">{t('studio_tests.smoke_hint', 'This test only checks that the action runs to the end, so it does not count as coverage. Add what should be true afterwards.')}</p> : null}
        </section>
    );
}

function MocksSection({ spec, onSpec, action, disabled }: { spec: Spec; onSpec: (s: Spec) => void; action?: ActionInfo; disabled?: boolean }) {
    const { t } = useTranslation();
    const steps = action?.mockable ?? [];
    return (
        <section className="flex flex-col gap-1.5" data-testid="spec-mocks">
            <h3 className={LABEL}>{t('studio_tests.form_mocks', 'What the AI steps answer')}</h3>
            <p className={HELP}>{steps.length
                ? t('studio_tests.form_mocks_help', 'A test never calls the AI or another service: give each step the answer it should get.')
                : t('studio_tests.form_no_mocks', 'This action has no AI steps or outside calls to answer.')}</p>
            {steps.map((m) => {
                const kind = t(`studio_tests.step_${m.kind}`, STEP_WORDS[m.kind] ?? t('studio_tests.step_other', 'A step that reaches outside'));
                const n = stepNumberOf(m.path);
                const label = n ? t('studio_tests.form_mock_step', 'Step {n}: {kind}', { n, kind }) : kind;
                return (
                    <label key={m.path} className="flex flex-col gap-1 text-xs text-[var(--ui-text-muted)]">
                        <span>{label}{m.resultVar ? ` · ${t('studio_tests.form_mock_into', 'its answer goes into {name}', { name: m.resultVar })}` : ''}</span>
                        <TextField value={mockOf(spec, m.path)} disabled={disabled} onChange={(e) => onSpec(withMock(spec, m.path, e.target.value))} />
                    </label>
                );
            })}
        </section>
    );
}

export interface SpecEditorProps {
    text: string;
    onChange: (text: string) => void;
    /** The action the test runs, with its steps that need an answer. */
    action?: ActionInfo;
    disabled?: boolean;
    /** The app, so a run can start from one of its rows; the rows api is injectable (tests). */
    appId?: string;
    rows?: RowsApi;
}

/** The simple form, or the JSON view; both edit `text`. */
export default function SpecEditor({ text, onChange, action, disabled, appId, rows }: SpecEditorProps) {
    const { t } = useTranslation();
    const [json, setJson] = useState(false);
    const read = readSpec(text);
    const onSpec = (s: Spec) => onChange(specText(s));
    const toggle = (
        <button type="button" className={TOGGLE} onClick={() => setJson((v) => !v)} data-testid="spec-mode">
            {json ? t('studio_tests.form_simple', 'Simple form') : t('studio_tests.form_json', 'JSON (advanced)')}
        </button>
    );
    if (json) return <div className="flex flex-col gap-2"><div className="flex justify-end">{toggle}</div><SpecField value={text} onChange={onChange} disabled={disabled} /></div>;
    return (
        <div className="flex flex-col gap-4" data-testid="spec-form">
            <div className="flex justify-end">{toggle}</div>
            {'error' in read ? (
                <p role="alert" className="text-xs text-[var(--ui-danger)]">{t('studio_tests.form_json_broken', 'The JSON has an error: fix it in the JSON view.')}</p>
            ) : (
                <>
                    <InputsSection spec={read.spec} onSpec={onSpec} disabled={disabled} appId={appId} rows={rows} action={action} />
                    <ExpectSection spec={read.spec} onSpec={onSpec} action={action} disabled={disabled} />
                    <MocksSection spec={read.spec} onSpec={onSpec} action={action} disabled={disabled} />
                </>
            )}
        </div>
    );
}
