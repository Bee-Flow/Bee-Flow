import { TextField } from '@/ui/fields';
import type { ModelTable } from '../tables/tablesManagerModel';
import { COMPARABLE, GROUPABLE, KINDS, NUMERIC, STATES, compatibleTypes, fieldsOf, findField, operators, relations, startRule, targetOf } from './rules';
import type { Rule, Check, Transition, Approval, Related, Op, Total } from './rules';
import type { Context } from './ruleValidation';
import { helpText, kindName, operationName } from './ruleText';
import { FieldPick, Pick, RoleChoices, TablePick, ValueInput } from './RuleControls';

interface Props<T extends Rule = Rule> {
    rule: T;
    ctx: Context;
    onChange: (rule: Rule) => void;
}
type Fields<T extends Rule> = Props<T> & { table: ModelTable };

function CheckValue({ rule, ctx, table, onChange }: Fields<Check>) {
    const { t } = ctx;
    const field = findField(table, rule.field);
    const alternatives = fieldsOf(table, compatibleTypes(field)).filter(f => f.key !== rule.field);
    const { value, otherField, ...base } = rule;
    return <>
        <Pick label={t('studio_business_rules.compare_with', 'Compare with')}
            value={otherField === undefined ? 'value' : 'field'} options={[
                { value: 'value', label: t('studio_business_rules.fixed', 'A fixed value') },
                { value: 'field', label: t('studio_business_rules.another', 'Another field') },
            ]} onChange={choice => onChange(choice === 'value' ? { ...base, value: '' } : { ...base, otherField: '' })} />
        {otherField === undefined
            ? <ValueInput label={t('studio_business_rules.value', 'Value')} field={field} value={value}
                onChange={v => onChange({ ...base, value: v })} />
            : <FieldPick label={t('studio_business_rules.other', 'Comparison field')} fields={alternatives} value={otherField}
                onChange={v => onChange({ ...base, otherField: v })} />}
    </>;
}

function RelatedValue({ rule, table, ctx, onChange }: Fields<Related>) {
    const { tables, t } = ctx;
    const linked = targetOf(tables, findField(table, rule.relation));
    const matches = compatibleTypes(findField(table, rule.field));
    return <>
        <FieldPick label={t('studio_business_rules.relation', 'Relationship')} value={rule.relation}
            fields={relations(tables, table)} onChange={relation => onChange({ ...rule, relation, relatedField: '' })} />
        <FieldPick label={t('studio_business_rules.related_field', 'Field on related record')} value={rule.relatedField}
            fields={fieldsOf(linked, matches)} onChange={relatedField => onChange({ ...rule, relatedField })} />
    </>;
}

function Comparison({ rule, table, ctx, onChange }: Fields<Check | Related>) {
    const { t } = ctx;
    const pick = (field: string) => {
        if (rule.kind === 'related') onChange({ ...rule, field, op: 'eq', relatedField: '' });
        else onChange({ ...rule, field, op: 'eq', ...(rule.otherField !== undefined ? { otherField: '' } : { value: '' }) });
    };
    return <>
        <FieldPick label={t('studio_business_rules.field', 'Field')} fields={fieldsOf(table, COMPARABLE)} value={rule.field} onChange={pick} />
        <Pick label={t('studio_business_rules.comparison', 'Condition')} value={rule.op}
            options={operators(findField(table, rule.field)).map(op => ({ value: op, label: operationName(op, t) }))}
            onChange={op => onChange({ ...rule, op: op as Op })} />
        {rule.kind === 'related'
            ? <RelatedValue rule={rule} table={table} ctx={ctx} onChange={onChange} />
            : <CheckValue rule={rule} table={table} ctx={ctx} onChange={onChange} />}
        <p className="studio-rule-help">{t('studio_business_rules.required', 'Both values are required. If a value is missing, the change is refused.')}</p>
    </>;
}

function StatusFields({ rule, table, ctx, onChange }: Fields<Transition | Approval>) {
    const { t } = ctx;
    const approval = rule.kind === 'approval';
    const key = approval ? rule.status : rule.field;
    const field = findField(table, key);
    const status = (label: string, value: string, update: (v: string) => Approval | Transition) =>
        <ValueInput key={label} label={label} field={field} value={value}
            maxLength={200} onChange={v => onChange(update(String(v)))} />;
    return <>
        <FieldPick label={t('studio_business_rules.status_field', 'Status field')} fields={fieldsOf(table, STATES)} value={key}
            onChange={next => onChange(approval
                ? { ...rule, status: next, approved: '', released: '', pending: '' }
                : { ...rule, field: next, from: '', to: '' })} />
        {approval ? <>
            {status(t('studio_business_rules.pending', 'Pending review'), rule.pending, pending => ({ ...rule, pending }))}
            {status(t('studio_business_rules.approved', 'Approved'), rule.approved, approved => ({ ...rule, approved }))}
            {status(t('studio_business_rules.released', 'Released'), rule.released, released => ({ ...rule, released }))}
        </> : <>
            {status(t('studio_business_rules.from', 'Required previous status'), rule.from, from => ({ ...rule, from }))}
            {status(t('studio_business_rules.to', 'Target status'), rule.to, to => ({ ...rule, to }))}
        </>}
        <RoleChoices roles={ctx.roles} selected={rule.roles} onChange={roles => onChange({ ...rule, roles })}
            label={approval ? t('studio_business_rules.approvers', 'Who can approve') : t('studio_business_rules.changers', 'Who can make this change')} />
    </>;
}

function LineFields({ rule, table, ctx, onChange }: Fields<Approval>) {
    const { tables, t } = ctx;
    const lines = rule.lines;
    if (!lines) return null;
    const linked = tables.filter(child => child.id !== table.id && relations(tables, child, table).length && fieldsOf(child, NUMERIC).length);
    const child = linked.find(item => item.id === lines.tableId);
    return <>
        <TablePick label={t('studio_business_rules.child', 'Table with related records')} tables={linked} value={lines.tableId}
            onChange={tableId => onChange({ ...rule, lines: { tableId, relation: '', field: '' } })} />
        <FieldPick label={t('studio_business_rules.parent', 'Link to this table')} fields={relations(tables, child, table)} value={lines.relation}
            onChange={relation => onChange({ ...rule, lines: { ...lines, relation } })} />
        <FieldPick label={t('studio_business_rules.sum_field', 'Field to add up')} fields={fieldsOf(child, NUMERIC)} value={lines.field}
            onChange={field => onChange({ ...rule, lines: { ...lines, field } })} />
        {!linked.length && <p className="studio-rule-help">{t('studio_business_rules.need_related', 'Add a number field and a relationship to this table in Tables.')}</p>}
    </>;
}

function ApprovalBasis({ rule, table, ctx, onChange }: Fields<Approval>) {
    const { t } = ctx;
    const { field, lines, ...base } = rule;
    return <>
        <Pick label={t('studio_business_rules.basis', 'Amount to check')} value={lines ? 'sum' : 'field'}
            options={[
                { value: 'field', label: t('studio_business_rules.own_amount', 'A value on this record') },
                { value: 'sum', label: t('studio_business_rules.related_amount', 'Sum of related records') },
            ]} onChange={value => onChange(value === 'sum'
                ? { ...base, lines: { tableId: '', relation: '', field: '' } }
                : { ...base, field: '' })} />
        {lines
            ? <LineFields rule={rule} ctx={ctx} table={table} onChange={onChange} />
            : <FieldPick label={t('studio_business_rules.amount', 'Amount field')} value={field}
                fields={fieldsOf(table, NUMERIC)} onChange={v => onChange({ ...rule, field: v })} />}
    </>;
}

function SumFields({ rule, table, ctx, onChange }: Fields<Total | Approval>) {
    const { t } = ctx;
    const approval = rule.kind === 'approval';
    const groupBy = (group: string) => {
        if (rule.kind !== 'total') return;
        const { group: _group, ...base } = rule;
        onChange(group ? { ...base, group } : base);
    };
    return <>
        {approval ? <ApprovalBasis rule={rule} table={table} onChange={onChange} ctx={ctx} /> : <>
            <FieldPick label={t('studio_business_rules.sum_field', 'Field to add up')} value={rule.field}
                fields={fieldsOf(table, NUMERIC)} onChange={field => onChange({ ...rule, field })} />
            <FieldPick label={t('studio_business_rules.group_by', 'Group by')} value={rule.group}
                empty={t('studio_business_rules.all', 'All records together')} fields={fieldsOf(table, GROUPABLE)} onChange={groupBy} />
        </>}
        <ValueInput label={approval ? t('studio_business_rules.threshold', 'Require approval above') : t('studio_business_rules.maximum', 'Maximum total')}
            field={{ key: 'limit', type: 'number' }} value={rule.limit} onChange={limit => onChange({ ...rule, limit: Number(limit) })} />
        <p className="studio-rule-help">{t('studio_business_rules.stored', 'Use a number field or a calculated number stored with the record. You can add fields in Tables.')}</p>
        {approval && <StatusFields rule={rule} table={table} onChange={onChange} ctx={ctx} />}
    </>;
}

function specific(rule: Rule, props: { ctx: Context; table: ModelTable; onChange: (rule: Rule) => void }) {
    switch (rule.kind) {
        case 'approval': case 'total': return <SumFields rule={rule} {...props} />;
        case 'transition': return <StatusFields rule={rule} {...props} />;
        default: return <Comparison rule={rule} {...props} />;
    }
}

export default function RuleFields({ ctx, rule, onChange }: Props) {
    const { tables, t } = ctx;
    const { tableId, kind, name, message, id } = rule;
    const reset = (table: string, next: Rule['kind']) => onChange(startRule({ name, message, id, tableId: table }, next));
    const table = tables.find(item => item.id === tableId);
    return <div className="studio-rule-grid">
        <label className="studio-rule-field studio-rule-wide">
            <span>{t('studio_business_rules.name', 'Rule name')}</span>
            <TextField value={name} onChange={event => onChange({ ...rule, name: event.target.value })} maxLength={100} />
        </label>
        <TablePick label={t('studio_business_rules.table', 'App table')} value={tableId} tables={tables} onChange={v => reset(v, kind)} />
        <Pick label={t('studio_business_rules.kind', 'Rule type')} value={kind}
            options={KINDS.map(value => ({ value, label: kindName(value, t) }))} onChange={v => reset(tableId, v as Rule['kind'])} />
        <p className="studio-rule-help">{helpText(kind, t)}</p>
        {table && specific(rule, { ctx, table, onChange })}
        <label className="studio-rule-field studio-rule-wide">
            <span>{t('studio_business_rules.message', 'Message when a change is refused')}</span>
            <TextField value={message} maxLength={240} onChange={event => onChange({ ...rule, message: event.target.value })} />
        </label>
    </div>;
}
