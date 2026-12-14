import useTranslation from '@/hooks/useTranslation';
import type { TableColumn } from '../inspector/aiFieldMatching';
import { defaultsFor, fieldName, isNumber, modes, setFeatures, type Analysis } from './config';
import { Choice, Column, Numeric } from './Inputs';

interface Props<A extends Analysis = Analysis> {
    value: A;
    fields: TableColumn[];
    onChange: (a: Analysis) => void;
    /** A formula or a field binding is edited separately in the action inspector. */
    boundInput?: boolean;
}

function ForecastFields({ value: a, fields, onChange }: Props<Extract<Analysis, { kind: 'forecast' }>>) {
    const { t } = useTranslation();
    return <>
        <Column fields={fields} label={t('studio_analysis.date')} value={a.dateField} onChange={(dateField) => onChange({ ...a, dateField })} />
        <Column fields={fields} label={t('studio_analysis.value')} value={a.valueField} onChange={(valueField) => onChange({ ...a, valueField })} />
        <div className="sa-pair">
            <Choice label={t('studio_analysis.interval')} value={a.interval ?? 'month'} choices={['day', 'week', 'month'] as const}
                onChange={(interval) => onChange({ ...a, interval })} />
            <Numeric label={t('studio_analysis.horizon')} value={a.horizon ?? 3} min={1} max={36} step={1}
                onChange={(horizon) => onChange({ ...a, horizon })} />
        </div>
        <Choice label={t('studio_analysis.aggregation')} value={a.aggregation ?? 'sum'} choices={['sum', 'mean'] as const}
            onChange={(aggregation) => onChange({ ...a, aggregation })} />
        <Choice label={t('studio_analysis.model')} value={a.method ?? 'auto'} choices={['auto', 'level', 'trend', 'seasonal'] as const}
            onChange={(method) => onChange({ ...a, method })} />
        <Choice label={t('studio_analysis.gaps')} value={a.gaps ?? 'reject'} choices={['reject', 'zero'] as const}
            onChange={(gaps) => onChange({ ...a, gaps })} />
    </>;
}

type PredictProps = Props<Extract<Analysis, { kind: 'predict' }>>;

function Features({ value: a, fields, onChange }: PredictProps) {
    const { t } = useTranslation();
    const candidates = fields.filter((f) => f.key !== a.valueField && f.type !== 'bool');
    const available = candidates.some(isNumber) ? candidates.filter((f) => isNumber(f) || a.features.includes(f.key)) : candidates;
    const missing = a.features.filter((key) => !available.some((f) => f.key === key));
    return <fieldset className="sa-features">
        <legend>{t('studio_analysis.features')}</legend>
        <p>{t('studio_analysis.features_hint')}</p>
        <div>
            {missing.map((key) => <label key={key}>
                <input type="checkbox" checked onChange={() => onChange(setFeatures(a, a.features.filter((k) => k !== key)))} />
                {t('studio_analysis.missing_column', { name: key })}
            </label>)}
            {available.map((f) => {
                const checked = a.features.includes(f.key);
                const next = checked ? a.features.filter((key) => key !== f.key) : [...a.features, f.key];
                return <label key={f.key}>
                    <input type="checkbox" disabled={!checked && a.features.length >= 8} checked={checked}
                        onChange={() => onChange(setFeatures(a, next))} />
                    {fieldName(f)}
                </label>;
            })}
        </div>
    </fieldset>;
}

function PredictionFields({ value: a, fields, onChange, boundInput }: PredictProps) {
    const { t } = useTranslation();
    return <>
        <Column fields={fields} label={t('studio_analysis.target')} value={a.valueField}
            onChange={(valueField) => onChange(setFeatures({ ...a, valueField }, a.features.filter((k) => k !== valueField)))} />
        <Features fields={fields} value={a} onChange={onChange} />
        {!boundInput && <>
            <Choice label={t('studio_analysis.predict_for')} choices={['blanks', 'scenario']} value={a.scenario ? 'scenario' : 'blanks'}
                onChange={(mode) => onChange(mode === 'blanks' ? { ...a, scenario: undefined }
                    : setFeatures({ ...a, scenario: {}, labelField: undefined }, a.features))} />
            {a.scenario ? a.features.map((key) => {
                const column = fields.find((f) => f.key === key);
                const v = a.scenario?.[key];
                return <Numeric key={key} label={column ? fieldName(column) : key} value={v === '' ? NaN : Number(v)} min={-1e12} max={1e12}
                    onChange={(n) => onChange({ ...a, scenario: { ...a.scenario, [key]: Number.isFinite(n) ? n : '' } })} />;
            }) : <Column fields={fields} label={t('studio_analysis.label')} value={a.labelField} optional={t('studio_analysis.row_number')}
                onChange={(labelField) => onChange({ ...a, labelField: labelField || undefined })} />}
        </>}
    </>;
}

function OptimizationFields({ value: a, fields, onChange, boundInput }: Props<Extract<Analysis, { kind: 'optimize' }>>) {
    const { t } = useTranslation();
    const item = { budget: 'item', assignment: 'task', route: 'stop' }[a.mode];
    return <>
        <Choice label={t('studio_analysis.goal')} choices={modes} value={a.mode} onChange={(mode) => onChange(defaultsFor(mode, fields))} />
        <Column label={t('studio_analysis.' + item)} fields={fields} value={a.labelField} onChange={(labelField) => onChange({ ...a, labelField })} />
        {a.mode === 'assignment' && <Column label={t('studio_analysis.resource')} fields={fields} value={a.resourceField}
            onChange={(resourceField) => onChange({ ...a, resourceField })} />}
        {a.mode !== 'route' && <Column label={t('studio_analysis.cost')} fields={fields} value={a.costField}
            onChange={(costField) => onChange({ ...a, costField })} />}
        {a.mode === 'budget' && <>
            <Column label={t('studio_analysis.benefit')} fields={fields} value={a.valueField} onChange={(valueField) => onChange({ ...a, valueField })} />
            {!boundInput && <Numeric label={t('studio_analysis.capacity')} value={a.capacity} min={0} max={1e9} step={0.01}
                onChange={(capacity) => onChange({ ...a, capacity })} />}
        </>}
        {a.mode === 'route' && <>
            <Column label={t('studio_analysis.latitude')} fields={fields} value={a.latitudeField} onChange={(latitudeField) => onChange({ ...a, latitudeField })} />
            <Column label={t('studio_analysis.longitude')} fields={fields} value={a.longitudeField} onChange={(longitudeField) => onChange({ ...a, longitudeField })} />
            <label>{t('studio_analysis.start')}<input type="text" required maxLength={120} value={a.start} onChange={(e) => onChange({ ...a, start: e.target.value })} /></label>
            <p>{t('studio_analysis.start_hint')}</p>
        </>}
    </>;
}

export default function AnalysisFields({ value: a, fields, onChange, boundInput }: Props) {
    const { t } = useTranslation();
    const props = { fields, onChange, boundInput };
    switch (a.kind) {
        case 'forecast': return <ForecastFields {...props} value={a} />;
        case 'predict': return <PredictionFields {...props} value={a} />;
        case 'optimize': return <OptimizationFields {...props} value={a} />;
        case 'detect_anomalies':
            return <>
                <Column fields={fields} label={t('studio_analysis.value')} value={a.valueField} onChange={(valueField) => onChange({ ...a, valueField })} />
                <Column fields={fields} label={t('studio_analysis.label')} value={a.labelField} optional={t('studio_analysis.row_number')}
                    onChange={(labelField) => onChange({ ...a, labelField: labelField || undefined })} />
                <Column fields={fields} label={t('studio_analysis.group')} value={a.groupField} optional={t('studio_analysis.all_rows')}
                    onChange={(groupField) => onChange({ ...a, groupField: groupField || undefined })} />
                <Numeric label={t('studio_analysis.threshold')} value={a.threshold ?? 3.5} min={1} max={10}
                    onChange={(threshold) => onChange({ ...a, threshold })} />
                <p>{t('studio_analysis.threshold_hint')}</p>
            </>;
    }
}
