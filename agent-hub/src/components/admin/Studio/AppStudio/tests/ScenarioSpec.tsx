/** Trigger and access tests edit the same spec a tool client reads. Unexposed input fields stay intact. */
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Select, TextField } from '@/ui/fields';
import { SpecField } from './TestFields';
import { ExpectSection } from './SpecForm';
import { readSpec, specText } from './testsModel';
import { shownValue, typedValue, type Spec } from './specForm';
import type { PersonaInfo } from './screenSpec';
import type { TestTable, TestTrigger } from './testsApi';

type Editor = { spec: Spec; tables: TestTable[]; personas: PersonaInfo[]; disabled: boolean; change: (spec: Spec) => void };
type PickerProps = { value: string; disabled: boolean; onChange: (value: string) => void };
const LABEL = 'flex min-w-0 flex-col gap-1 text-xs text-[var(--ui-text-muted)]';
const FIELD_ROW = 'grid min-w-0 grid-cols-2 items-end gap-2';
const obj = (raw: unknown): Spec => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Spec : {};
const matches = (table: TestTable, ref: unknown) => table.key === ref || table.id === ref || table.name === ref;

export function triggerExample(trigger: TestTrigger, tables: TestTable[]): Spec {
    const table = tables.find(t => t.id === trigger.tableId);
    const event = trigger.on?.[0] ?? 'create';
    return {
        write: { table: table?.key ?? trigger.tableId, event, ...(event === 'create' ? {} : { row: '' }) },
        expect: [{ path: 'fired', op: 'eq', value: trigger.enabled ? 1 : 0 }],
    };
}

function TablePicker({ value, tables, disabled, onChange }: PickerProps & { tables: TestTable[] }) {
    const { t } = useTranslation();
    const key = tables.find(table => matches(table, value))?.key;
    return (
        <label className={LABEL}>
            {t('studio_tests.scenario_table', 'Table')}
            <Select value={key ?? ''} disabled={disabled} onChange={e => onChange(e.target.value)}>
                {!key && <option value="">{value || t('studio_tests.select_table', 'Choose a table')}</option>}
                {tables.map(table => <option key={table.id} value={table.key}>{table.name}</option>)}
            </Select>
        </label>
    );
}

function PersonaPicker({ value, personas, disabled, onChange, owner }: PickerProps & { personas: PersonaInfo[]; owner?: boolean }) {
    const { t } = useTranslation();
    const missing = value && !personas.some(p => 'persona:' + p.key === value);
    return (
        <label className={LABEL}>
            {t('studio_tests.scenario_persona', 'Test as')}
            <Select value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
                {owner && <option value="">{t('studio_tests.test_owner', 'Owner of the test copy')}</option>}
                {missing && <option value={value}>{value}</option>}
                {personas.map(p => <option key={p.key} value={'persona:' + p.key}>{p.label}</option>)}
            </Select>
        </label>
    );
}

/** Values in a write, or the equality filters of a read. Never load sample records from the app. */
function TableValues({ table, values, label, disabled, change }: {
    table?: TestTable; values: Spec; label: string; disabled: boolean; change: (values: Spec) => void;
}) {
    const { t } = useTranslation();
    const fields = table?.fields ?? [];
    const available = fields.filter(f => !Object.hasOwn(values, f.key));
    return (
        <div className="flex flex-col gap-2">
            {Object.entries(values).map(([key, value]) => (
                <div key={key} className="flex items-end gap-2">
                    <label className={LABEL + ' flex-1'}>
                        {fields.find(f => f.key === key)?.name ?? key}
                        <TextField value={shownValue(value)} disabled={disabled} onChange={e => change({ ...values, [key]: typedValue(e.target.value) })} />
                    </label>
                    <IconButton icon={X} label={t('studio_tests.form_remove', 'Remove')} disabled={disabled} onClick={() => {
                        const { [key]: _removed, ...rest } = values;
                        change(rest);
                    }} />
                </div>
            ))}
            {available.length ? (
                <Select aria-label={label} value="" disabled={disabled} onChange={e => change({ ...values, [e.target.value]: '' })}>
                    <option disabled value="">{label}</option>
                    {available.map(f => <option key={f.key} value={f.key}>{f.name}</option>)}
                </Select>
            ) : null}
        </div>
    );
}

function TriggerEditor({ spec, tables, personas, disabled, change }: Editor) {
    const { t } = useTranslation();
    const write = obj(spec.write);
    const { as: _as, ...rest } = spec;
    const set = (next: Spec) => change({ ...spec, write: next });
    const table = tables.find(row => matches(row, write.table));
    const setEvent = (event: string) => {
        const { row, values, ...base } = write;
        set({ ...base, event, ...(event === 'create' ? {} : { row: row ?? '' }), ...(event === 'delete' ? {} : { values }) });
    };
    return (
        <>
            <div className={FIELD_ROW}>
                <TablePicker tables={tables} value={String(write.table ?? '')} disabled={disabled} onChange={key => set({ ...write, table: key })} />
                <label className={LABEL}>
                    {t('studio_tests.trigger_event', 'Change to simulate')}
                    <Select value={String(write.event ?? '')} disabled={disabled} onChange={e => setEvent(e.target.value)}>
                        <option value="create">{t('studio_tests.event_create', 'Add a row')}</option>
                        <option value="update">{t('studio_tests.event_update', 'Change a row')}</option>
                        <option value="delete">{t('studio_tests.event_delete', 'Remove a row')}</option>
                    </Select>
                </label>
            </div>
            {write.event !== 'create' && (
                <label className={LABEL}>
                    {t('studio_tests.trigger_row', 'Row key from test data')}
                    <TextField value={String(write.row ?? '')} maxLength={40} disabled={disabled} onChange={e => set({ ...write, row: e.target.value })} />
                </label>
            )}
            {write.event !== 'delete' && (
                <TableValues table={table} values={obj(write.values)} label={t('studio_tests.add_value', 'Set a field')} disabled={disabled} change={values => set({ ...write, values })} />
            )}
            <PersonaPicker owner personas={personas} value={String(spec.as ?? '')} disabled={disabled} onChange={as => change(as ? { ...rest, as } : rest)} />
            <ExpectSection spec={spec} onSpec={change} disabled={disabled} paths={['fired', 'firedAll.count', 'ok', 'stopped']} />
        </>
    );
}

function AccessEditor({ spec, tables, personas, disabled, change }: Editor) {
    const { t } = useTranslation();
    const probes = Array.isArray(spec.probes) ? spec.probes.map(obj) : [];
    const set = (next: Spec[]) => change({ ...spec, probes: next });
    const add = () => set([...probes, { as: 'persona:' + personas[0].key, table: tables[0].key, read: { count: 0 } }]);
    return (
        <>
            {!personas.length && <p className={LABEL}>{t('studio_tests.access_persona_needed', 'Add a persona with a role or group in Test data before running this test.')}</p>}
            {probes.map((probe, index) => {
                const read = obj(probe.read);
                const table = tables.find(row => matches(row, probe.table));
                const patch = (p: Spec) => set(probes.map((row, i) => i === index ? { ...row, ...p } : row));
                return (
                    <div className="flex flex-col gap-2 rounded-md border border-[var(--ui-border)] p-3" key={index}>
                        <div className={FIELD_ROW}>
                            <PersonaPicker personas={personas} value={String(probe.as ?? '')} disabled={disabled} onChange={as => patch({ as })} />
                            <TablePicker tables={tables} value={String(probe.table ?? '')} disabled={disabled} onChange={key => patch({ table: key })} />
                        </div>
                        <TableValues table={table} values={obj(read.where)} label={t('studio_tests.add_condition', 'Filter by field')} disabled={disabled}
                            change={where => patch({ read: { ...read, where } })} />
                        <div className="flex items-end gap-2">
                            <label className={LABEL + ' flex-1'}>
                                {t('studio_tests.read_count', 'Expected visible rows')}
                                <TextField type="number" min={0} step={1} value={String(read.count ?? '')} disabled={disabled}
                                    onChange={e => patch({ read: { ...read, count: e.target.value ? Number(e.target.value) : null } })} />
                            </label>
                            <IconButton icon={X} label={t('studio_tests.remove_probe', 'Remove read check')} disabled={disabled} onClick={() => set(probes.filter((_, i) => i !== index))} />
                        </div>
                    </div>
                );
            })}
            <Button icon={Plus} size="sm" onClick={add} disabled={disabled || probes.length >= 50 || !tables.length || !personas.length}>{t('studio_tests.add_probe', 'Add a read check')}</Button>
        </>
    );
}

export function ScenarioSpec({ kind, text, onChange, ...editor }: Omit<Editor, 'spec' | 'change'> & {
    kind: 'access' | 'trigger'; text: string; onChange: (text: string) => void;
}) {
    const { t } = useTranslation();
    const [json, setJson] = useState(false);
    const parsed = readSpec(text);
    const help = kind === 'access'
        ? t('studio_tests.access_help', 'Check the access rules for every test persona. Add a read check to verify how many rows a particular person can see.')
        : t('studio_tests.trigger_help', 'Simulate a change in the test copy. Count how often the trigger would fire without starting its action.');
    const Fields = kind === 'access' ? AccessEditor : TriggerEditor;
    return (
        <div className="flex min-w-0 flex-col gap-3">
            <Button className="self-end" size="sm" variant="ghost" disabled={'error' in parsed} onClick={() => setJson(!json)}>
                {json ? t('studio_tests.form_simple', 'Simple form') : t('studio_tests.form_json', 'JSON (advanced)')}
            </Button>
            {json || 'error' in parsed ? <SpecField help={help} value={text} onChange={onChange} disabled={editor.disabled} /> : (
                <>
                    <p className={LABEL}>{help}</p>
                    <Fields {...editor} spec={parsed.spec} change={spec => onChange(specText(spec))} />
                </>
            )}
        </div>
    );
}
