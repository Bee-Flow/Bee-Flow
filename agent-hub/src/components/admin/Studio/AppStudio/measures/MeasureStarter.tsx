import { useState } from 'react';
import { Calculator, Hash, Sigma, Table2, ChartNoAxesCombined } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';
import { Button } from '@/ui/Button';
import { dateFieldsOfTable, fieldsForFn, measurableTables, type MeasureDraft } from './measureEdit';
import type { MeasureModel } from './measuresModel';

interface Props {
    model: MeasureModel | null | undefined;
    onNew: (draft: MeasureDraft) => void;
    onTables?: () => void;
    disabled: boolean;
}

type StarterTable = ReturnType<typeof measurableTables>[number];
type Operation = 'count' | 'sum' | 'avg';
const refOf = (table: StarterTable) => table.key || table.id || '';

/** Open an editable measure. No table data is sent to the assistant. Nothing is saved yet. */
export default function MeasureStarter({ model, onNew, onTables, disabled }: Props) {
    const { t } = useTranslation();
    const [ref, setRef] = useState('');
    const [field, setField] = useState('');
    const tables = measurableTables(model);
    const table = tables.find((tb) => refOf(tb) === ref) || tables[0];
    const numbers = fieldsForFn(table, 'sum');
    const column = numbers.find((f) => f.key === field) || numbers[0];
    if (!table) return onTables ? (
        <div className="studio-measure-starter">
            <p>{t('studio_workspace.measure_need_table', 'Add an app table or transform your source into a model table to start measuring.')}</p>
            <Button icon={Table2} size="sm" onClick={onTables}>{t('studio_workspace.measure_tables', 'Go to tables')}</Button>
        </div>
    ) : null;
    const start = (fn: Operation, name: string) => onNew({
        name, table: refOf(table), fn, field: fn === 'count' ? '' : column.key, dateField: dateFieldsOfTable(table)[0]?.key ?? '',
        filters: [], variants: [],
    });
    const label = column?.name || column?.key || '';
    return (
        <section className="studio-measure-starter" data-testid="measure-starter">
            <h3><Calculator size={17} aria-hidden />{t('studio_workspace.measure_quick', 'Start with your data')}</h3>
            <div className="studio-measure-inputs">
                <label>{t('studio_workspace.measure_from', 'Source table')}
                    <Select value={refOf(table)} disabled={disabled} onChange={(e) => { setRef(e.target.value); setField(''); }}>
                        {tables.map((tb) => <option key={refOf(tb)} value={refOf(tb)}>{tb.name || refOf(tb)}</option>)}
                    </Select>
                </label>
                {column && <label>{t('studio_workspace.measure_amount', 'Numeric field')}
                    <Select value={column.key} disabled={disabled} onChange={(e) => setField(e.target.value)}>
                        {numbers.map((f) => <option key={f.key} value={f.key}>{f.name || f.key}</option>)}
                    </Select>
                </label>}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button size="sm" icon={Hash} disabled={disabled} onClick={() => start('count', t('studio_workspace.number_of', 'Number of {table}', { table: table.name || refOf(table) }))}>
                    {t('studio_workspace.count_rows', 'Count rows')}
                </Button>
                {column && <>
                    <Button size="sm" icon={Sigma} disabled={disabled} onClick={() => start('sum', t('studio_workspace.total_of', 'Total {field}', { field: label }))}>
                        {t('studio_workspace.sum', 'Sum')}
                    </Button>
                    <Button size="sm" icon={ChartNoAxesCombined} disabled={disabled} onClick={() => start('avg', t('studio_workspace.average_of', 'Average {field}', { field: label }))}>
                        {t('studio_workspace.average', 'Average')}
                    </Button>
                </>}
            </div>
            <p>{t('studio_workspace.measure_open', 'Choose a calculation to preview it. You can adjust filters, dates and formatting before saving.')}</p>
        </section>
    );
}
