import { useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { IconButton } from '@/ui/IconButton';
import { TextField } from '@/ui/fields';
import { findField, MAX_EXAMPLES, targetOf } from './rules';
import type { Example, ExampleData, ExampleRow, Rule } from './rules';
import type { Context } from './ruleValidation';
import type { ModelField, ModelTable } from '../tables/tablesManagerModel';
import { Pick, ValueInput } from './RuleControls';
import { nextRow, sampleTables, suggested } from './exampleData';

interface Editing {
    ctx: Context;
    rule: Rule;
    onChange: (rule: Rule) => void;
}
interface SampleProps extends Omit<Editing, 'onChange'> {
    item: Example;
    change: (item: Example) => void;
}
type RecordProps = {
    table: ModelTable;
    columns: Set<string>;
    data: ExampleData;
    other: ExampleData;
    ctx: Context;
    update: (rows: ExampleRow[]) => void;
};

function SampleValue({ field, ctx, data, value, set }: {
    field: ModelField; ctx: Context; data: ExampleData; value: unknown; set: (v: unknown) => void;
}) {
    const target = targetOf(ctx.tables, field);
    const label = field.name || field.key || '';
    const empty = ctx.t('studio_business_rules.no_value', 'No value');
    if (target && data[target.id]?.length) {
        const options = data[target.id].map((row, i) => ({
            value: row.id,
            label: ctx.t('studio_business_rules.link_example', '{table} record {index}', { table: target.name || target.key, index: i + 1 }),
        }));
        return <Pick label={label} options={options} empty={empty} value={String(value ?? '')} onChange={v => set(v || null)} />;
    }
    return <ValueInput label={label} value={value} field={field} maxLength={4096} empty={empty}
        onChange={v => set(v === '' || Number.isNaN(v) ? null : v)} />;
}

function SampleRows({ table, columns, data, other, ctx, update }: RecordProps) {
    const { t } = ctx;
    const rows = data[table.id] ?? [];
    const name = table.name || table.key;
    const add = () => update([...rows, nextRow(rows, other[table.id] ?? [])]);
    const edit = (index: number, key: string, value: unknown) =>
        update(rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
    return <div className="studio-rule-samples">
        {rows.map((row, i) => {
            const rowLabel = t('studio_business_rules.link_example', '{table} record {index}', { table: name, index: i + 1 });
            const keys = new Set([...columns, ...Object.keys(row).filter(k => k !== 'id' && findField(table, k))]);
            return <fieldset key={row.id} className="studio-rule-grid">
                <legend>{rowLabel}</legend>
                {[...keys].map(key => {
                    const field = findField(table, key);
                    if (!field) return null;
                    return <SampleValue key={key} ctx={ctx} field={field} data={data} value={row[key]} set={v => edit(i, key, v)} />;
                })}
                <IconButton icon={Trash2} label={t('studio_business_rules.remove_record', 'Remove {record}', { record: rowLabel })}
                    onClick={() => update(rows.filter((_, n) => n !== i))} />
            </fieldset>;
        })}
        <Button size="sm" icon={Plus} variant="ghost" onClick={add} disabled={rows.length >= 100}>
            {t('studio_business_rules.add_record', 'Add record to {table}', { table: name })}
        </Button>
    </div>;
}

function RecordSet({ ctx, rule, item, change, part }: SampleProps & { part: 'before' | 'rows' }) {
    const data = item[part] ?? {};
    const other = (part === 'before' ? item.rows : item.before) ?? {};
    const tables = sampleTables(rule, ctx.tables);
    for (const id of Object.keys(data)) if (!tables.has(id)) tables.set(id, new Set());
    return <div>
        <h4>{part === 'before' ? ctx.t('studio_business_rules.before', 'Before the change') : ctx.t('studio_business_rules.after', 'After the change')}</h4>
        {Array.from(tables, ([id, columns]) => {
            const table = ctx.tables.find(candidate => candidate.id === id);
            if (!table) return null;
            return <SampleRows key={id} ctx={ctx} data={data} other={other} table={table} columns={columns}
                update={rows => change({ ...item, [part]: { ...data, [id]: rows } })} />;
        })}
    </div>;
}

function SampleForm(props: SampleProps) {
    const { item, ctx, rule, change } = props;
    const { roles, t } = ctx;
    return <div className="studio-rule-stack">
        <div className="studio-rule-grid">
            <label className="studio-rule-field">
                <span>{t('studio_business_rules.example_name', 'Example name')}</span>
                <TextField value={item.name} maxLength={100} onChange={event => change({ ...item, name: event.target.value })} />
            </label>
            <Pick label={t('studio_business_rules.expected', 'Expected result')} value={String(item.expected)} options={[
                { value: 'true', label: t('studio_business_rules.allow', 'Allow') },
                { value: 'false', label: t('studio_business_rules.refuse', 'Refuse') },
            ]} onChange={v => change({ ...item, expected: v === 'true' })} />
            {'roles' in rule && <Pick label={t('studio_business_rules.act_as', 'Act as')} value={item.role}
                options={Array.from(roles, ([value, label]) => ({ value, label }))} onChange={role => change({ ...item, role })} />}
        </div>
        {(item.before || 'roles' in rule) && <RecordSet {...props} part="before" />}
        <RecordSet {...props} part="rows" />
    </div>;
}

export default function RuleExamples({ ctx, rule, onChange }: Editing) {
    const { t } = ctx;
    const examples = rule.examples ?? [];
    const [reset, confirm] = useState(false);
    const [opened, open] = useState(0);
    const set = (next: Example[]) => onChange({ ...rule, examples: next });
    function replace() {
        confirm(false);
        open(0);
        set(suggested(rule, ctx));
    }
    return <div className="studio-rule-stack">
        <p className="studio-rule-help">{t('studio_business_rules.example_help', 'Use fictional data only. Test an allowed change and a refused change for each rule. These examples never change real records.')}</p>
        {examples.map((item, index) => {
            const change = (next: Example) => set(examples.map((example, i) => i === index ? next : example));
            const label = item.name || t('studio_business_rules.unnamed', 'New example');
            return <section className="studio-rule-example" key={index}>
                <div className="studio-rule-row">
                    <button className="studio-rule-expand" type="button" aria-expanded={opened === index}
                        onClick={() => open(opened === index ? -1 : index)}>{label}</button>
                    <span>{item.expected ? t('studio_business_rules.allow', 'Allow') : t('studio_business_rules.refuse', 'Refuse')}</span>
                    <IconButton icon={Trash2} label={t('studio_business_rules.remove_example', 'Remove {example}', { example: label })}
                        onClick={() => set(examples.filter((_, i) => i !== index))} />
                </div>
                {opened === index && <SampleForm rule={rule} item={item} ctx={ctx} change={change} />}
            </section>;
        })}
        <div className="studio-rule-row">
            <Button icon={Plus} size="sm" disabled={examples.length >= MAX_EXAMPLES} onClick={() => {
                const [sample] = suggested(rule, ctx);
                set([...examples, { ...sample, name: '' }]);
                open(examples.length);
            }}>{t('studio_business_rules.add_example', 'Add example')}</Button>
            <Button size="sm" icon={RefreshCw} variant="ghost" onClick={() => examples.length ? confirm(true) : replace()}>
                {t('studio_business_rules.suggest', 'Use suggested examples')}
            </Button>
        </div>
        <Dialog open={reset} title={t('studio_business_rules.reset', 'Replace these examples?')} onClose={() => confirm(false)}
            description={t('studio_business_rules.reset_body', 'This replaces all examples for this rule with two editable suggestions.')}
            primary={{ label: t('studio_business_rules.replace', 'Replace examples'), onClick: replace }} />
    </div>;
}
