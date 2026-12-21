import { Checkbox, Select, TextField } from '@/ui/fields';
import useTranslation from '@/hooks/useTranslation';
import type { ModelField, ModelTable } from '../tables/tablesManagerModel';
import { choices, typeOf } from './rules';

type Option = { value: string; label: string };
type PickProps = {
    label: string;
    value?: string;
    onChange: (value: string) => void;
    options: Option[];
    empty?: string;
    none?: string;
};

export function Pick({ label, value = '', onChange, options, empty, none }: PickProps) {
    const { t } = useTranslation();
    const missing = value && !options.some(o => o.value === value);
    return <label className="studio-rule-field">
        <span>{label}</span>
        <Select value={value} onChange={event => onChange(event.target.value)} disabled={!options.length && !empty}>
            <option value="" disabled={!empty}>{empty || (!options.length && none) || t('studio_business_rules.choose', 'Choose…')}</option>
            {missing && <option value={value} disabled>{t('studio_business_rules.unavailable', '{value} is unavailable', { value })}</option>}
            {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
    </label>;
}

export function TablePick({ tables, ...rest }: Omit<PickProps, 'options'> & { tables: ModelTable[] }) {
    const { t } = useTranslation();
    return <Pick {...rest} options={tables.map(table => ({ value: table.id, label: table.name || table.key }))}
        none={t('studio_business_rules.no_table', 'No matching table')} />;
}

export function FieldPick({ fields, ...rest }: Omit<PickProps, 'options'> & { fields: ModelField[] }) {
    const { t } = useTranslation();
    return <Pick {...rest} options={fields.flatMap(field => field.key ? [{ value: field.key, label: field.name || field.key }] : [])}
        none={t('studio_business_rules.no_field', 'No matching field')} />;
}

type ValueProps = {
    label: string;
    field?: ModelField;
    value?: unknown;
    onChange: (value: number | string) => void;
    maxLength?: number;
    empty?: string;
};

export function ValueInput({ label, field, value, onChange, maxLength = 512, empty }: ValueProps) {
    const options = choices(field);
    const type = typeOf(field);
    const number = type === 'number';
    const input = number ? 'number' : type === 'date' ? 'date' : type === 'datetime' ? 'datetime-local' : 'text';
    const shown = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value) : '';
    if (options.length) return <Pick label={label} value={shown} options={options} onChange={onChange} empty={empty} />;
    return <label className="studio-rule-field">
        <span>{label}</span>
        <TextField type={input} value={type === 'datetime' ? shown.replace(/Z$/, '') : shown} step={number ? 'any' : undefined}
            maxLength={maxLength} onChange={event => onChange(number ? event.target.valueAsNumber : event.target.value)} />
    </label>;
}

export function RoleChoices({ roles, selected, label, onChange }: {
    roles: Map<string, string>; selected: string[]; label: string; onChange: (roles: string[]) => void;
}) {
    const { t } = useTranslation();
    const all = new Map(roles);
    for (const role of selected) if (!all.has(role)) all.set(role, t('studio_business_rules.unavailable', '{value} is unavailable', { value: role }));
    return <fieldset className="studio-rule-roles">
        <legend>{label}</legend>
        {Array.from(all, ([key, text]) => <label key={key} className="inline-flex cursor-pointer items-center gap-2">
            <Checkbox checked={selected.includes(key)} onChange={event => onChange(
                event.target.checked ? [...selected, key] : selected.filter(item => item !== key),
            )} />
            {text}
        </label>)}
        <p>{t('studio_business_rules.role_note', 'These roles still need permission to change the record and its fields.')}</p>
    </fieldset>;
}
