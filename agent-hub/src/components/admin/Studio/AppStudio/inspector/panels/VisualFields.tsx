import { VisualInputs } from './VisualInputs';
import Toggle from '@/components/shared/Toggle';
import { visualSources } from '@shared/appDefinition/visualSources.mts';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import type { VisualPart, VisualPatch } from '@shared/appDefinition/visualDesign.mts';
import type { PartChange } from '@shared/appDefinition/visualOps.mts';
import useAppTables from '../../bi/useAppTables';
import { isObject } from '../../state/actionSteps';
import { NumberField, SelectField, TextField } from './kit';

type Option = { value: string; label: string };
type Update = (patch: Extract<PartChange, { op: 'patch' }>['patch']) => void;
export type FieldProps = { part: VisualPart; value: VisualPatch; update: Update };
type Obj = Record<string, unknown>;
const objectOf = (v: unknown): Obj => isObject(v) ? v : {};
const entries = (v: unknown) => Object.entries(objectOf(v));

function useFields(appId: string, decl: Obj, repeated?: boolean) {
    // A row may arrive through a child component, even in a different module.
    const members = [...entries(decl.props), ...entries(decl.queries)];
    const rows = repeated || members.some(([, member]) => isObject(objectOf(member).shape));
    const tablesNeeded = members.some(([, member]) => typeof objectOf(objectOf(member).shape).table === 'string');
    const { tables } = useAppTables(tablesNeeded ? appId : null);
    const { t } = useTranslation();
    const { fields } = visualSources(decl, { tables });
    const options = Array.from(fields.values()).filter(field => rows || field.value.startsWith('props.'));
    return options.map(field => field.value === 'item.id'
        ? { ...field, label: t('studio_visual.record_id', 'Record ID') } : field);
}

function includeCurrent(fields: Option[], current: string | undefined, t: TranslateFn) {
    return current && !fields.some(field => field.value === current)
        ? [...fields, { value: current, label: t('studio_visual.reconnect', 'Choose another field') }] : fields;
}

function memberOptions(members: unknown, prefix: string) {
    return entries(members).map(([name, member]) => ({ value: prefix + name, label: String(objectOf(member).label || name) }));
}

function FixedText({ part, value, update }: FieldProps) {
    const { t } = useTranslation();
    const isInput = part.tag === 'input' || part.tag === 'textarea';
    const title = isInput ? t('studio_visual.placeholder', 'Placeholder')
        : part.tag === 'img' ? t('studio_visual.alt', 'Image description') : t('studio_visual.text', 'Text');
    return <TextField label={title} value={value.text ?? part.text ?? (isInput ? part.label : '')}
        onChange={text => update({ text })} />;
}

export function ContentFields({ part, value, update, appId, decl }: FieldProps & { appId: string; decl: Obj }) {
    const { t } = useTranslation();
    const fields = useFields(appId, decl, part.repeated);
    const actions = [...memberOptions(decl.events, 'event.'), ...memberOptions(decl.targets, 'target.')];
    const action = value.event ? 'event.' + value.event : value.target ? 'target.' + value.target : '';
    return (
        <div className="flex flex-col gap-2">
            {part.repeated && <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_visual.repeated_hint', 'This design repeats for each item. Choose a field under Content to show a different value for each one.')}
            </p>}
            {(fields.length > 0 || value.field) && <SelectField label={t('studio_visual.content', 'Content')} value={value.field || ''}
                options={[{ value: '', label: t('studio_visual.fixed', 'Original or fixed text') }, ...includeCurrent(fields, value.field, t)]}
                onChange={field => update({ field })} />}
            {!value.field && <FixedText {...{ part, value, update }} />}
            {actions.length > 0 && <SelectField label={t('studio_visual.click', 'On click')} value={action}
                options={[{ value: '', label: t('studio_visual.original_action', 'Original behaviour') }, ...actions]}
                onChange={selected => update({
                    inputs: {},
                    event: selected.startsWith('event.') ? selected.slice(6) : '',
                    target: selected.startsWith('target.') ? selected.slice(7) : '',
                })} />}
            <VisualInputs {...{ value, decl, fields, update }} />
            {(fields.length > 0 || value.when) && <SelectField label={t('studio_visual.when', 'Show when a value is present')} value={value.when || ''}
                options={[{ value: '', label: t('studio_visual.always', 'No extra condition') }, ...includeCurrent(fields, value.when, t)]} onChange={when => update({ when })} />}
            <Toggle label={t('studio_visual.display', 'Show this part')} checked={!value.hidden} onChange={on => update({ hidden: !on })} />
        </div>
    );
}

function Colour({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
    return (
        <label className="flex items-center justify-between gap-1 text-xs">
            {label}
            <input aria-label={label} type="color" className="h-8 w-10 cursor-pointer rounded border border-[var(--border-default)]"
                value={value} onChange={event => onChange(event.currentTarget.value)} />
        </label>
    );
}

function numberFields(labels: [keyof VisualPatch, string, number, number][], value: VisualPatch, update: Update) {
    return labels.map(([key, label, min, max]) => (
        <NumberField key={key} label={label} value={value[key] as number | undefined}
            onChange={n => update({ [key]: n === null ? null : Math.max(min, Math.min(n, max)) })} />
    ));
}

export function AppearanceFields({ part, value, update }: FieldProps) {
    const { t } = useTranslation();
    const unset: Option = { value: '', label: t('studio_visual.original', 'Original') };
    return (
        <details className="text-sm">
            <summary className="cursor-pointer font-medium">{t('studio_visual.appearance', 'Appearance and spacing')}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
                <Colour label={t('studio_visual.color', 'Text colour')} value={value.color || '#172033'} onChange={color => update({ color })} />
                <Colour label={t('studio_visual.fill', 'Background')} value={value.background || '#ffffff'} onChange={background => update({ background })} />
                {numberFields([
                    ['fontSize', t('studio_visual.font', 'Text size'), 8, 160],
                    ['weight', t('studio_visual.weight', 'Font weight'), 100, 900],
                    ['padding', t('studio_visual.padding', 'Padding'), 0, 192],
                    ['radius', t('studio_visual.radius', 'Corner radius'), 0, 999],
                ], value, update)}
                <SelectField label={t('studio_visual.align', 'Alignment')} value={value.align} options={[
                    unset, { value: 'left', label: t('studio_visual.left', 'Left') },
                    { value: 'center', label: t('studio_visual.center', 'Centre') }, { value: 'right', label: t('studio_visual.right', 'Right') },
                ]} onChange={align => update({ align: (align || null) as VisualPatch['align'] })} />
                <SelectField label={t('studio_visual.width', 'Width')} value={value.width} options={[
                    unset, { value: 'auto', label: t('studio_visual.auto', 'Automatic') }, { value: 'full', label: t('studio_visual.full', 'Full width') },
                ]} onChange={width => update({ width: (width || null) as VisualPatch['width'] })} />
                {part.children && <>
                    <SelectField label={t('studio_visual.direction', 'Layout')} value={value.direction} options={[
                        unset, { value: 'row', label: t('studio_visual.row', 'Row') }, { value: 'column', label: t('studio_visual.column', 'Column') },
                    ]} onChange={direction => update({ direction: (direction || null) as VisualPatch['direction'] })} />
                    {numberFields([['gap', t('studio_visual.gap', 'Gap'), 0, 160]], value, update)}
                </>}
            </div>
            {part.children && <Toggle label={t('studio_visual.compact', 'Stack on narrow screens')} checked={!!value.compact}
                onChange={compact => update({ compact })} />}
        </details>
    );
}
