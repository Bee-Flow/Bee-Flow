import useTranslation from '@/hooks/useTranslation';
import type { VisualPatch } from '@shared/appDefinition/visualDesign.mts';
import { canSupply } from '@shared/appDefinition/visualSources.mts';
import { inputContract, type InputBinding, type InputMap } from '@shared/appDefinition/visualInputs.mts';
import { NumberField, SelectField, TextField } from './kit';

type Option = { value: string; label: string; types?: string[] };
interface InputProps {
    name: string;
    type: string;
    fields: Option[];
    current?: InputBinding;
    change: (binding?: InputBinding) => void;
}

function defaultFor(type: string) {
    if (type === 'number') return 0;
    if (type === 'boolean') return false;
    return '';
}

function FixedValue({ name, type, value, change }: InputProps & { value: string | number | boolean }) {
    const { t } = useTranslation();
    const label = t('studio_visual.fixed_for', 'Value for {name}', { name });
    if (type === 'number') return (
        <NumberField label={label} value={Number(value)} step="any"
            onChange={next => change(next === null ? undefined : { fixed: next })} />
    );
    if (type === 'boolean') return (
        <SelectField label={label} value={String(value)} options={[
            { value: 'true', label: t('studio_visual.yes', 'Yes') },
            { value: 'false', label: t('studio_visual.no', 'No') },
        ]} onChange={next => change({ fixed: next === 'true' })} />
    );
    return <TextField label={label} value={String(value)} onChange={next => change({ fixed: next })} />;
}

function InputSource(props: InputProps) {
    const { t } = useTranslation();
    const { name, type, fields, current, change } = props;
    const source = current && 'fixed' in current ? 'fixed' : current?.field ?? '';
    const options = [{ value: '', label: t('studio_visual.default_input', 'Match by name') }, ...fields];
    if (type !== 'string[]' && type !== 'json') options.push({ value: 'fixed', label: t('studio_visual.fixed_value', 'Fixed value') });
    const automatic = fields.some(field => field.value === 'props.' + name || field.value === 'item.' + name);
    const missing = !source && !automatic;
    if (source && !options.some(o => o.value === source)) options.push({ value: source, label: t('studio_visual.reconnect', 'Choose another field') });
    return (
        <div className="flex flex-col gap-1">
            <SelectField label={t('studio_visual.send', 'Send {name}', { name })} value={source} options={options}
                onChange={next => change(next === 'fixed' ? { fixed: defaultFor(type) } : next ? { field: next } : undefined)}
                hint={missing ? t('studio_visual.input_needed', 'Choose a value to enable this action.') : undefined} />
            {current && 'fixed' in current && <FixedValue {...props} value={current.fixed} />}
        </div>
    );
}

export function VisualInputs({ value, decl, fields, update }: {
    value: VisualPatch;
    decl: Record<string, unknown>;
    fields: Option[];
    update: (patch: { inputs: InputMap }) => void;
}) {
    const contract = inputContract(decl, value);
    if (!contract) return null;
    const set = (key: string, next?: InputBinding) => {
        const inputs = { ...value.inputs };
        if (next === undefined) delete inputs[key];
        else inputs[key] = next;
        update({ inputs });
    };
    return Object.entries(contract.types).map(([name, type]) =>
        <InputSource key={name} name={name} type={type}
            fields={fields.filter(field => !field.types || canSupply(field.types, type))} current={value.inputs?.[name]}
            change={next => set(name, next)} />);
}
