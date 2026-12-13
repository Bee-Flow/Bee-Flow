import { useRelationChoices } from './relationChoices';
import ComboBox, { BindingLoader, CANDIDATE_LIMIT } from './comboBox';
import useTranslation from '@/hooks/useTranslation';
import { useFormField } from '../formContext';
import useValueFrom from '../useValueFrom';
import useInputChange from '../useInputChange';
import type { NodeProps } from './appNode.types';
import type { ComboOption } from './comboBox';
import type { BindingInput } from '../resolveBinding.types';

/**
 * App Studio runtime — 'input_relation'. Spec: server/appStudio/componentSpecs.js.
 *
 * A record picker submits an id or id array. The initial page, search, selected
 * labels and client-side formula filters share the same scope in relationChoices.
 */
export { CANDIDATE_LIMIT };

interface InputRelationProps {
    name?: string;
    label?: string;
    tableId?: string | null;
    displayField?: string | null;
    multiple?: boolean;
    required?: boolean;
    filter?: string | null;
    valueFrom?: BindingInput;
}

function relationIds(value: unknown, multiple: boolean) {
    const ids = (Array.isArray(value) ? value : [value]).filter((id): id is ComboOption['id'] =>
        (typeof id === 'string' && !!id.trim()) || (typeof id === 'number' && Number.isFinite(id)));
    return multiple ? Array.from(new Set(ids)) : (ids[0] ?? null);
}

export default function AppInputRelation({ node }: NodeProps<InputRelationProps>) {
    const { t } = useTranslation();
    const {
        name, label = t('studio_apps_runtime.inputs.related', 'Related'), tableId = null, displayField = null,
        multiple = false, required = false, filter = null,
    } = node.props || {};
    const { value, setValue: setField, error } = useFormField<ComboOption['id'] | ComboOption['id'][]>({
        name, defaultValue: multiple ? [] : null, required, label,
    });
    useValueFrom(node, (next) => setField(relationIds(next, multiple)));
    // A pick or a removal is the person's own change: it fires onChange (schema 3).
    const fireChange = useInputChange(node, name);
    const setValue = (next: ComboOption['id'] | ComboOption['id'][] | null) => { setField(next); fireChange(next); };
    const id = `${node.id}-input`;

    const selectedIds = multiple ? (Array.isArray(value) ? value : []) : (value != null ? [value] : []) as ComboOption['id'][];

    const choices = useRelationChoices({ tableId, displayField, filter }, selectedIds);

    return (
        <>
            {choices.source && <BindingLoader binding={choices.source} sample={choices.sample} />}
            {choices.search && <BindingLoader binding={choices.search} />}
            {choices.picked && <BindingLoader binding={choices.picked} />}
            <ComboBox
                id={id}
                label={label}
                required={required}
                error={error}
                options={choices.options}
                onQueryChange={choices.setQuery}
                selectedIds={selectedIds}
                multiple={multiple}
                part="input_relation"
                disabled={!tableId}
                placeholder={t('studio_apps_runtime.inputs.search_records', 'Search records…')}
                disabledText={t('studio_apps_runtime.inputs.no_table', 'No table selected')}
                isLoading={choices.isLoading}
                loadError={choices.loadError}
                emptyText={t('studio_apps_runtime.inputs.no_records', 'No matching records.')}
                onPick={(cid) => {
                    if (multiple) { if (!selectedIds.includes(cid)) setValue([...selectedIds, cid]); }
                    else setValue(cid);
                }}
                onRemove={(cid) => {
                    if (multiple) setValue(selectedIds.filter((x) => x !== cid));
                    else setValue(null);
                }}
            />
        </>
    );
}
