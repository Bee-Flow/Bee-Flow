import useTranslation from '@/hooks/useTranslation';
import type { StepSettingsProps } from '../flow/StepSettings.types';
import FilterRowsEditor from '../bi/FilterRowsEditor';
import type { FilterEntry } from '../bi/FilterRowsEditor.types';
import { fieldsForTable, type AppTable } from '../bi/useAppTables';
import AnalysisFields from './AnalysisFields';
import { Choice } from './Inputs';
import { defaultsFor, isScalar, records } from './config';
import { inputKey, recordsConfig, replaceOptions } from './stepConfig';
import './workspace.css';

type Props = StepSettingsProps & { tables: AppTable[] };

export default function AnalysisSettings({ step, tables, disabled, onChange, definition, node }: Props) {
    const { t } = useTranslation();
    const config = recordsConfig(step);
    if (!config) return null;
    const { source, task, value, boundInput } = config;
    const tableId = typeof source.tableId === 'string' ? source.tableId : '';
    const available = tables.filter((table) => table.layer !== 'raw');
    const fields = fieldsForTable(available, tableId).filter(isScalar);
    const filters = Array.isArray(source.filter) ? source.filter as FilterEntry[] : [];
    const select = (id: string) => {
        const next = defaultsFor(task, fieldsForTable(available, id).filter(isScalar));
        onChange({ ...replaceOptions(step, next), source: records({ tableId: id }) });
    };
    const input = inputKey(step);
    return <>
        <fieldset className="sa-form" disabled={disabled}>
            <label>{t('studio_analysis.source')}
                <select value={tableId} onChange={(e) => select(e.target.value)}>
                    <option value="">{t('studio_analysis.choose_table')}</option>
                    {tableId && !available.some((item) => item.id === tableId) &&
                        <option value={tableId}>{available.find((item) => item.key === tableId)?.name || tableId}</option>}
                    {available.map((item) => <option key={item.id} value={item.id}>{item.name || item.key}</option>)}
                </select>
            </label>
            <button type="button" className="sa-link" onClick={() => onChange({ ...step, source: { kind: 'formula', expr: 'value.rows' } })}>
                {t('studio_analysis.formula_rows')}
            </button>
            {tableId && <>
                <AnalysisFields fields={fields} value={value} onChange={(next) => onChange(replaceOptions(step, next))} boundInput={boundInput} />
                {input && <button type="button" className="sa-link" onClick={() => onChange({
                    ...step, [input]: boundInput ? undefined : { kind: 'formula', expr: input === 'scenario' ? 'value.inputs' : 'value.budget' },
                })}>{boundInput ? t('studio_analysis.static') : t('studio_analysis.dynamic')}</button>}
                {filters.length > 1 && <Choice label={t('studio_analysis.matching')} value={source.match === 'any' ? 'any_filter' : 'all_filters'}
                    choices={['all_filters', 'any_filter']}
                    onChange={(v) => onChange({ ...step, source: { ...source, match: v === 'any_filter' ? 'any' : 'all' } })} />}
            </>}
        </fieldset>
        {tableId && <FilterRowsEditor fields={fields} filters={filters} definition={definition} node={node} disabled={disabled}
            allowFormula allowGroups allowIgnoreCase onChange={(filter) => onChange({ ...step, source: { ...source, filter } })} />}
    </>;
}
