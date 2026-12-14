import useTranslation from '@/hooks/useTranslation';
import { filterLabels } from '@/appCode/ui/operations/queueModel';
import type { PanelProps } from '../appDefinition';
import { registerInspector } from '../registry';
import BindingField from './BindingField';
import { FieldKeyField, SelectField, TextField, usePatch, type FieldKeyFieldProps } from './kit';
import { specPropLabel } from './specPropLabel';

interface Props {
    source?: FieldKeyFieldProps['source'];
    resources?: FieldKeyFieldProps['source'];
    days?: string;
    startDate?: string;
    initialFilter?: string;
    actionLabel?: string;
    doneValue?: string;
    [name: string]: unknown;
}

const MAPPINGS = {
    work_queue: {
        main: ['titleKey', 'statusKey', 'dueKey', 'assigneeKey'],
        extra: ['priorityKey', 'detailKey', 'descriptionKey', 'toneKey', 'idKey'],
        settings: ['initialFilter', 'actionLabel', 'doneValue'],
    },
    estimate_sheet: {
        main: ['titleKey', 'quantityKey', 'unitCostKey', 'hoursPerUnitKey', 'hourlyRateKey'],
        extra: ['unitKey', 'groupKey', 'subgroupKey', 'idKey'],
        settings: [],
    },
    resource_planner: {
        main: ['titleKey', 'resourceIdKey', 'dateKey', 'hoursKey'],
        extra: ['startKey', 'detailKey', 'toneKey', 'idKey'],
        settings: ['resources', 'days', 'startDate', 'resourceKey', 'nameKey', 'subtitleKey', 'capacityKey', 'availabilityKey'],
    },
};
type Type = keyof typeof MAPPINGS;
type Input = PanelProps<Props>;

function OperationInspector({ node, definition, onCommit, disabled = false }: Input) {
    const { t } = useTranslation();
    const props: Props = node.props || {};
    const type = node.type as Type;
    const { main, extra } = MAPPINGS[type];
    const patch = usePatch(node, definition, onCommit);
    const label = (name: string) => specPropLabel(name, t);
    const keys = (names: string[], source = props.source) => names.map(name => <FieldKeyField
        key={name} source={source} label={label(name)} ariaLabel={label(name)} disabled={disabled}
        value={typeof props[name] === 'string' ? props[name] : null}
        onChange={value => patch({ [name]: value || null })} />);
    const hints = {
        work_queue: t('studio_operations.queue_help', 'Match the status to the value for completed tasks. Add a task action under Actions.'),
        estimate_sheet: t('studio_operations.estimate_help', 'Select quantity and unit cost. To include labour, select both hours per unit and hourly rate.'),
        resource_planner: t('studio_operations.plan_help', 'Match each booking to the ID of a person or resource. Capacity defaults to eight hours on weekdays.'),
    };
    return (
        <div className="flex flex-col gap-3">
            <BindingField label={t('studio_operations.data', 'Rows')} value={props.source}
                onChange={value => patch({ source: value })} definition={definition} disabled={disabled} />
            <strong className="text-sm">{t('studio_operations.main_fields', 'Match fields')}</strong>
            <p className="text-xs text-[var(--text-secondary)]">{hints[type]}</p>
            {keys(main)}
            {type === 'resource_planner' && <>
                <BindingField label={t('studio_operations.team', 'People and equipment')} value={props.resources}
                    onChange={value => patch({ resources: value })} definition={definition} disabled={disabled} />
                {keys(['resourceKey', 'nameKey', 'capacityKey'], props.resources)}
                <SelectField label={label('days')} value={props.days || '5'} disabled={disabled} onChange={days => patch({ days })}
                    options={[
                        { value: '1', label: t('studio_operations.day', 'Day') },
                        { value: '5', label: t('studio_operations.workweek', 'Work week') },
                        { value: '7', label: t('studio_operations.week', 'Full week') },
                        { value: 'month', label: t('studio_operations.month', 'Month') },
                    ]} />
            </>}
            {type === 'work_queue' && <>
                <TextField label={label('doneValue')} value={props.doneValue} disabled={disabled} onChange={doneValue => patch({ doneValue })} />
                <TextField label={label('actionLabel')} value={props.actionLabel} disabled={disabled} onChange={actionLabel => patch({ actionLabel })} />
                <SelectField label={label('initialFilter')} value={props.initialFilter || 'open'} disabled={disabled}
                    options={filterLabels(t).map(([value, name]) => ({ value, label: name }))} onChange={initialFilter => patch({ initialFilter })} />
            </>}
            <details className="rounded-lg border border-[var(--border-default)] p-3">
                <summary className="cursor-pointer text-xs font-medium">{t('studio_operations.extras', 'Additional fields')}</summary>
                <div className="mt-3 flex flex-col gap-3">
                    {keys(extra)}
                    {type === 'resource_planner' && <>
                        {keys(['subtitleKey', 'availabilityKey'], props.resources)}
                        <TextField label={label('startDate')} type="date" disabled={disabled} value={props.startDate} onChange={startDate => patch({ startDate: startDate || null })} />
                    </>}
                </div>
            </details>
            <p className="text-xs text-[var(--text-secondary)]">{t('studio_operations.action_help', 'To save changes, connect an action that updates the record and refreshes the table.')}</p>
        </div>
    );
}

for (const [type, { main, extra, settings }] of Object.entries(MAPPINGS)) {
    registerInspector(type, OperationInspector, { props: ['source', ...main, ...extra, ...settings] });
}
