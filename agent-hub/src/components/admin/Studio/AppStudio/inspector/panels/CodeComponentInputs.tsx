import { useState } from 'react';
import Toggle from '@/components/shared/Toggle';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition, AppNode } from '../appDefinition';
import type { BindingDraft } from './BindingField.types';
import { MeasureBinding } from './BindingField/MeasureBinding';
import { TableBinding } from './BindingField/TableBinding';
import { tableFitsShape } from './codeTableFit';
import { NumberField, SelectField, TextAreaField, TextField } from './kit';

/**
 * The inputs of a placed code component, one per declaration of its component, with the same
 * pickers a built-in component has:
 *
 *   a simple prop (text, number, switch, choice, list)   a fixed value, { kind: 'static', value }
 *   a binding prop                                        the rows of a table (filter, sort, limit) or
 *                                                          measures, the kinds the prop declares; only
 *                                                          a table its shape fits, never a raw one
 *                                                          (./codeTableFit.ts)
 *   a variable prop                                       an app variable, { kind: 'formula', expr: 'vars.<name>' }
 *   a query                                               the read it runs: rows of a table or measures,
 *                                                          as its shape says; a plain read (filter,
 *                                                          search, one sort field, a limit), what
 *                                                          the code's reader keeps
 *
 * The label is the component's own (`label`, else the name), its `description` is the hint, and
 * an input the component requires without a default says so in its label.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const LABEL = 'text-xs font-medium text-[var(--text-secondary)]';
const DATA_KINDS = ['records', 'measures'] as const;
type DataKind = typeof DATA_KINDS[number];

/** Whether a declaration needs a value from the instance (required, no default to fall back on). */
export function needsValue(decl: Obj): boolean {
    return decl.required === true && decl.default === undefined;
}

/** The label a declaration gives itself, else its name. */
/**
 * The label of a declared input: its own, else its code name written as words ("dealCount" and
 * "deal_count" read "Deal count", "deals" reads "Deals"), never the bare code name.
 */
export function labelOf(decl: Obj, name: string): string {
    if (typeof decl.label === 'string' && decl.label) return decl.label;
    const words: string[] = [];
    let word = '';
    for (const ch of name) {
        const upper = ch >= 'A' && ch <= 'Z';
        if (ch === '_' || ch === '-' || ch === ' ' || (upper && word)) { if (word) words.push(word); word = upper ? ch : ''; continue; }
        word += ch;
    }
    if (word) words.push(word);
    const text = words.map((w) => w.toLowerCase()).join(' ');
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : name;
}

function useLabel(decl: Obj, name: string): string {
    const { t } = useTranslation();
    const label = labelOf(decl, name);
    return needsValue(decl) ? t('studio_code.input_required', '{label} (required)', { label }) : label;
}

const hintOf = (decl: Obj): string | undefined => (typeof decl.description === 'string' && decl.description ? decl.description : undefined);

/** The kind of read a shape stands for (server appStudio/code/codeComponents.mts shapeKind). */
function shapeKind(shape: unknown): DataKind {
    return isObj(shape) && Array.isArray(shape.measures) ? 'measures' : 'records';
}

/** The fixed value an instance holds for a prop: `{ kind: 'static', value }`, else the declared default. */
function staticValue(value: unknown, decl: Obj): unknown {
    if (isObj(value) && value.kind === 'static') return value.value;
    return value === undefined ? decl.default : undefined;
}

interface Shared {
    appId: string | null;
    definition: AppDefinition;
    node: AppNode;
    disabled: boolean;
}

export interface InputProps extends Shared {
    name: string;
    decl: Obj;
    value: unknown;
    /** The new value of this input; undefined takes it away. */
    onChange: (value: unknown) => void;
}

interface DataInputProps extends Shared {
    label: string;
    hint?: string;
    kinds: readonly DataKind[];
    /** The declared shape: which tables are offered. */
    shape: unknown;
    /** A query: no choice its reader would drop. */
    plainRead?: boolean;
    value: unknown;
    onChange: (value: unknown) => void;
}

/** A binding of one of `kinds`, as the pickers edit it. */
function isDraftOf(value: unknown, kinds: readonly DataKind[]): value is BindingDraft {
    return isObj(value) && typeof value.kind === 'string' && (kinds as readonly string[]).includes(value.kind);
}

/** A code binding reads rows: a single row is the first of them (the code gets a list either way). */
function asRows(next: BindingDraft): BindingDraft {
    return next.kind === 'record' ? { ...next, kind: 'records', limit: 1 } : next;
}

/** The data an input reads: the table picker or the measure picker, the kinds it allows. */
function DataInput({ label, hint, kinds, shape, plainRead = false, value, onChange, appId, definition, node, disabled }: DataInputProps) {
    const { t } = useTranslation();
    const current = isDraftOf(value, kinds) ? value : null;
    const [picked, setPicked] = useState<DataKind>(kinds[0] ?? 'records');
    const kind = (current?.kind as DataKind | undefined) ?? picked;
    const kindLabels: Record<DataKind, string> = {
        records: t('studio_code.input_kind_records', 'Rows of a table'),
        measures: t('studio_code.input_kind_measures', 'Measures'),
    };
    return (
        <div className="flex flex-col gap-1" data-code-input={label}>
            <span className={LABEL}>{label}</span>
            {hint ? <p className="text-xs text-[var(--text-muted)]">{hint}</p> : null}
            {kinds.length > 1 ? (
                <SelectField
                    ariaLabel={t('studio_code.input_kind', 'What {label} reads', { label })}
                    value={kind}
                    onChange={(next) => {
                        setPicked(next as DataKind);
                        if (current && next !== current.kind) onChange(undefined);
                    }}
                    options={kinds.map((k) => ({ value: k, label: kindLabels[k] }))}
                    disabled={disabled}
                />
            ) : null}
            {kind === 'measures' ? (
                <MeasureBinding binding={current ?? { kind: 'measures' }} onChange={onChange} appId={appId} disabled={disabled} />
            ) : (
                <TableBinding
                    binding={current ?? { kind: 'records', tableId: '' }}
                    onChange={(next) => onChange(next.tableId ? asRows(next) : undefined)}
                    appId={appId}
                    disabled={disabled}
                    definition={definition}
                    node={node}
                    offerTable={(tbl) => tableFitsShape(tbl, shape)}
                    noneFit={t('studio_code.input_no_fitting_table', 'No table of the app has the fields {label} reads. Add them in the data model, or ask the builder to change the component.', { label })}
                    plainRead={plainRead}
                />
            )}
        </div>
    );
}

/** The app variable a variable prop reads: a formula on that variable, or nothing. */
function VariableInput({ name, decl, value, onChange, definition, disabled }: InputProps) {
    const { t } = useTranslation();
    const label = useLabel(decl, name);
    const vars = (Array.isArray(definition.variables) ? definition.variables : [])
        .map((v) => (isObj(v) && typeof v.name === 'string' ? v.name : ''))
        .filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
    const expr = isObj(value) && value.kind === 'formula' && typeof value.expr === 'string' ? value.expr : '';
    const currentVar = expr.startsWith('vars.') ? expr.slice('vars.'.length) : '';
    return (
        <SelectField
            label={label}
            hint={hintOf(decl)}
            value={vars.includes(currentVar) ? currentVar : ''}
            onChange={(v) => onChange(v ? { kind: 'formula', expr: `vars.${v}` } : undefined)}
            options={[{ value: '', label: t('studio_code.wire_none_var', 'No variable') }, ...vars.map((v) => ({ value: v, label: v }))]}
            disabled={disabled}
        />
    );
}

/** A list of texts, one per line. The text is kept as typed; the list holds the lines that have something. */
function ListInput({ name, decl, value, onChange, disabled }: InputProps) {
    const { t } = useTranslation();
    const label = useLabel(decl, name);
    const fixed = staticValue(value, decl);
    const [text, setText] = useState(() => (Array.isArray(fixed) ? fixed.map(String).join('\n') : ''));
    return (
        <TextAreaField
            label={label}
            hint={hintOf(decl) ?? t('studio_code.input_list_hint', 'One item per line.')}
            value={text}
            onChange={(next) => {
                setText(next);
                onChange({ kind: 'static', value: next.split('\n').map((line) => line.trim()).filter(Boolean) });
            }}
            disabled={disabled}
        />
    );
}

const TEXT_TYPES = new Set(['string', 'url', 'icon', 'markdown']);

/** A prop with a fixed value: a switch, a number, a choice or a text. */
function FixedInput({ name, decl, value, onChange, disabled }: InputProps) {
    const label = useLabel(decl, name);
    const hint = hintOf(decl);
    const fixed = staticValue(value, decl);
    const set = (v: unknown) => onChange({ kind: 'static', value: v });
    const type = String(decl.type);
    if (type === 'boolean') return <Toggle label={label} checked={fixed === true} onChange={set} disabled={disabled} />;
    if (type === 'int' || type === 'number') {
        return <NumberField label={label} hint={hint} value={typeof fixed === 'number' ? fixed : null} onChange={set} disabled={disabled} step={type === 'int' ? 1 : undefined} />;
    }
    if (type === 'enum') {
        const options = (Array.isArray(decl.values) ? decl.values : []).map((v) => ({ value: String(v), label: String(v) }));
        return <SelectField label={label} hint={hint} value={typeof fixed === 'string' ? fixed : ''} onChange={set} options={options} disabled={disabled} />;
    }
    if (TEXT_TYPES.has(type)) return <TextField label={label} hint={hint} value={typeof fixed === 'string' ? fixed : ''} onChange={set} disabled={disabled} />;
    return null;
}

/** One declared prop of the component, with the picker its type takes. */
export function PropInput(props: InputProps) {
    const { decl, name } = props;
    const label = useLabel(decl, name);
    if (decl.type === 'binding') {
        const declaredKinds = Array.isArray(decl.bindingKinds) ? DATA_KINDS.filter((k) => (decl.bindingKinds as unknown[]).includes(k)) : [];
        return <DataInput {...props} label={label} hint={hintOf(decl)} kinds={declaredKinds.length ? declaredKinds : ['records']} shape={decl.shape} />;
    }
    if (decl.type === 'variable') return <VariableInput {...props} />;
    if (decl.type === 'stringList') return <ListInput {...props} />;
    return <FixedInput {...props} />;
}

/** The keys a records query reads (server appStudio/code/queryPlaceholders.mts RECORDS_QUERY_KEYS); the broker drops any other. */
const RECORDS_QUERY_KEYS = ['kind', 'tableId', 'filter', 'search', 'sort', 'limit'];

/** A records query keeps only the keys the broker reads; a measures query is the picker's as it is. */
function queryValue(next: unknown): unknown {
    if (!isObj(next) || next.kind !== 'records') return next;
    return Object.fromEntries(Object.entries(next).filter(([key]) => RECORDS_QUERY_KEYS.includes(key)));
}

/** One declared query: the read it runs, of the kind its shape asks for. */
export function QueryInput(props: InputProps) {
    const { t } = useTranslation();
    const { decl, name, onChange } = props;
    const params = isObj(decl.params) ? Object.entries(decl.params).filter(([, type]) => type !== 'cursor').map(([param]) => param) : [];
    const hint = [hintOf(decl), params.length ? t('studio_code.query_params', 'The component passes {names} when it reads; the builder can use them in the filter.', { names: params.join(', ') }) : '']
        .filter(Boolean).join(' ');
    return <DataInput {...props} onChange={(next) => onChange(queryValue(next))} label={labelOf(decl, name)} hint={hint || undefined} kinds={[shapeKind(decl.shape)]} shape={decl.shape} plainRead />;
}
