import { ListFilterPlus, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';
import { fieldName, isNumber, type Preview } from './config';

type PickProps<T extends string> = { label: string; value: T; choices: readonly T[]; onChange: (choice: T) => void };

export function Choice<T extends string>({ label, value, choices, onChange }: PickProps<T>) {
    const { t } = useTranslation();
    return <label>{label}
        <select value={value} onChange={(e) => onChange(e.target.value as T)}>
            {choices.map((key) => <option key={key} value={key}>{t('studio_analysis.' + key)}</option>)}
        </select>
    </label>;
}

type ColumnProps = {
    fields: TableColumn[]; value?: string; label: string; optional?: string;
    onChange: (key: string) => void;
};

export function Column({ label, fields, value, onChange, optional }: ColumnProps) {
    const { t } = useTranslation();
    return <label>{label}
        <select value={value ?? ''} required={!optional} onChange={(e) => onChange(e.target.value)}>
            <option value="">{optional || t('studio_analysis.choose')}</option>
            {value && !fields.some((f) => f.key === value) &&
                <option value={value} disabled>{t('studio_analysis.missing_column', { name: value })}</option>}
            {fields.map((f) => <option key={f.key} value={f.key}>{fieldName(f)}</option>)}
        </select>
    </label>;
}

type NumericProps = {
    label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number | 'any';
};

export function Numeric({ label, value, onChange, min, max, step = 'any' }: NumericProps) {
    return <label>{label}
        <input required type="number" step={step} min={min} max={max} value={Number.isFinite(value) ? value : ''}
            onChange={(e) => onChange(e.target.valueAsNumber)} />
    </label>;
}

interface FilterProps {
    fields: TableColumn[];
    where: Preview['where'];
    onChange: (where: Preview['where']) => void;
}

export function RowFilter({ fields, where, onChange }: FilterProps) {
    const { t } = useTranslation();
    if (!where) return <button type="button" className="sa-link" onClick={() => onChange({ field: '', value: '' })}>
        <ListFilterPlus size={14} aria-hidden />{t('studio_analysis.filter')}
    </button>;
    const column = fields.find((f) => f.key === where.field);
    const set = (value: string | number | boolean) => onChange({ ...where, value });
    const label = t('studio_analysis.equals');
    return <div className="sa-filter">
        <Column fields={fields} label={t('studio_analysis.column')} value={where.field}
            onChange={(field) => onChange({ field, value: fields.some((f) => f.key === field && f.type === 'bool') ? true : '' })} />
        {column?.type === 'bool'
            ? <Choice label={label} value={where.value ? 'yes' : 'no'} choices={['yes', 'no']} onChange={(v) => set(v === 'yes')} />
            : <label>{label}<input required maxLength={250} type={column && isNumber(column) ? 'number' : 'text'} step="any"
                value={String(where.value)} onChange={({ target }) => set(target.type === 'number' && target.value ? target.valueAsNumber : target.value)} /></label>}
        <button type="button" className="sa-link" onClick={() => onChange(undefined)}>
            <X size={14} aria-hidden />{t('studio_analysis.remove_filter')}
        </button>
    </div>;
}
