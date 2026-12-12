import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useFieldRemoval } from './useFieldRemoval';
import { RepeatableList } from '@/components/admin/product-website/fields';
import FormulaField from '../inspector/logic/FormulaField';
import { TextField } from '../inspector/panels/kit';
import LocaleNumberField, { WholeNumberHint } from './LocaleNumberField';
import { fieldTypeWord } from './fieldTypeWords';
import { FieldIcon } from './FieldIcon';
import { isWholeNumberField } from './numberInput';
import { safeTargetTypes } from './fieldConversions';
import FieldDisplayEditor from './FieldDisplayEditor';
import { withTypeShape } from './fieldDisplay';
import FieldRulesEditor from './FieldRulesEditor';
import FieldAccessEditor from './FieldAccessEditor';
import FieldIndexToggles, { FieldIndexHelp } from './FieldIndexToggles';
import { withIndexingForType } from './fieldIndexing';
import { withAccessForType } from './fieldAccess';
import { withoutRules } from './fieldRules';
import LinkedFieldEditor from './LinkedFieldEditor';
import LiveTypeNotice from './LiveTypeNotice';
import type { LiveTypeChange } from './LiveTypeNotice';
import { isLinkType, withLinkType } from './linkedFieldsModel';
import RelationDisplayField from './RelationDisplayField';
import TableIndexesEditor from './TableIndexesEditor';
import type { ModelField, ModelTable } from './tablesManagerModel';
import type { FieldFocus } from './useEngineMove';
import type { TranslateFn } from '@/hooks/useTranslation';
import { nameFromKey, newFieldId, slugifyKey } from './fieldKeys';

/**
 * App Studio — the field editor for ONE data-model table.
 *
 * Edits the table's display name and its fields (key/name/type + per-type
 * options: required, unique, default, a relation target, or a computed
 * expression, and the optional field rules in FieldRulesEditor). Pure
 * controlled component: every change bubbles the next table object through
 * onChange; the parent (TablesManager) owns the model + Save.
 *
 * Field keys follow the server grammar (KEY_RE: a lowercase letter then
 * letters/digits/underscore) — a key is a real SQLite column name, so it is
 * slugified as the user types and never collides with a system column.
 *
 * Once a field EXISTS server-side its key is frozen: every screen, formula and
 * saved view that already reads the field addresses it by key, and renaming it
 * migrates the column out from under them. `savedTable` (the live table as the
 * server knows it) marks which fields that applies to; renaming stays possible
 * behind an explicit, warned opt-in.
 */

const fieldTypes = (t: TranslateFn) => [
    { value: 'text', label: t('studio_apps_tables.designer.type_text', 'Text') },
    { value: 'richtext', label: t('studio_apps_tables.designer.type_richtext', 'Rich text') },
    { value: 'number', label: t('studio_apps_tables.designer.type_number', 'Number') },
    { value: 'date', label: t('studio_apps_tables.designer.type_date', 'Date') },
    { value: 'datetime', label: t('studio_apps_tables.designer.type_datetime', 'Date & time') },
    { value: 'bool', label: t('studio_apps_tables.designer.type_bool', 'Yes / no') },
    { value: 'select', label: t('studio_apps_tables.designer.type_select', 'Select') },
    { value: 'multiselect', label: t('studio_apps_tables.designer.type_multiselect', 'Multi-select') },
    { value: 'relation', label: t('studio_apps_tables.designer.type_relation', 'Relation') },
    { value: 'file', label: t('studio_apps_tables.designer.type_file', 'File') },
    { value: 'computed', label: t('studio_apps_tables.designer.type_computed', 'Computed') },
    { value: 'autonumber', label: t('studio_apps_fieldtypes.type_autonumber', 'Auto number') },
    { value: 'json', label: t('studio_apps_fieldtypes.type_json', 'JSON') },
    { value: 'user', label: t('studio_apps_fieldtypes.type_user', 'Person') },
    { value: 'lookup', label: t('studio_apps_di.type_lookup', 'Lookup') },
    { value: 'rollup', label: t('studio_apps_di.type_rollup', 'Rollup') },
];

// The key helpers live in ./fieldKeys; other modules import them from here as well.
export { newFieldId, slugifyKey,  } from './fieldKeys';

const CHECK_CLS = 'accent-[var(--accent-primary)]';
const FIELD_CLS =
    'w-full px-3 py-2 rounded-md text-sm border bg-[var(--bg-tertiary)] ' +
    'border-[var(--border-default)] text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)] ' +
    'focus:border-[var(--accent-primary)] transition-colors disabled:opacity-50';

/** A choice stored as an object. */
interface ChoiceObject {
    value?: unknown;
    label?: unknown;
}

/** A choice as the user reads it — the server stores strings or { value, label }. */
function optionLabel(option: unknown): string {
    if (option && typeof option === 'object') return String((option as ChoiceObject).label ?? (option as ChoiceObject).value ?? '');
    return String(option ?? '');
}
function nextOption(option: unknown, text: string) {
    return (option && typeof option === 'object') ? { ...option, value: text, label: text } : text;
}

/** Switching to a choice type seeds a few blank choices to fill in. */
function typePatch(field: ModelField, type: string): Partial<ModelField> {
    const patch: Partial<ModelField> = { type };
    if ((type === 'select' || type === 'multiselect') && !Array.isArray(field.options)) patch.options = ['', '', ''];
    return patch;
}

interface FieldEditorProps {
    field: ModelField;
    update: (next: ModelField) => void;
    tables?: ModelTable[] | null;
    currentTableId?: string;
    /** The table being edited (a lookup reads through its relations). */
    table?: ModelTable | null;
    saved: boolean;
    /** The type the server has for a saved field: only safe conversions from it are offered. */
    savedType?: string;
    /** The app's role keys; the column rights of the field are edited when they are given. */
    roles?: string[] | null;
    /** False for a linked table: its columns (and their indexes) live in the Studio table. */
    ownStorage?: boolean;
    disabled: boolean;
    live?: LiveTypeChange | null;
}

/** The type options a field may take: all of them for a new field, the safe conversions for a saved one. */
function typeOptions(t: TranslateFn, field: ModelField, saved: boolean, savedType: string | undefined) {
    const all = fieldTypes(t);
    if (!saved) return all;
    const allowed = new Set([...safeTargetTypes(savedType), field.type || 'text']);
    return all.filter((ft) => allowed.has(ft.value));
}

function FieldEditor({ field, update: updateField, tables, currentTableId, table, saved, savedType, roles, ownStorage = true, disabled, live = null }: FieldEditorProps) {
    const { t } = useTranslation();
    // Every change drops the index options the field can no longer carry (a computed field
    // made read-time, a relation made many): their toggles are gone and the server refuses them.
    const update = (next: ModelField) => updateField(withIndexingForType(next));
    const set =(patch: Partial<ModelField>) => update({ ...field, ...patch });
    // While a key is still auto-derived (blank or matches the name's slug), keep
    // deriving it from the name; once the user edits the key explicitly, leave it.
    // A saved field's key is frozen — its name is then just a label.
    const keyIsAuto = !saved && (!field.key || field.key === slugifyKey(field.name));
    // The other way round too: a new field given only a column name is named after it, never saved
    // without a name. Only while the name is empty or still the one made here from the column name.
    const [namedByKey, setNamedByKey] = useState(false);
    const nameIsAuto = !saved && (!field.name || namedByKey);
    const [renaming, setRenaming] = useState(false);

    return (
        <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
                <TextField
                    label={t('studio_apps_tables.designer.name', 'Name')}
                    value={field.name}
                    onChange={(v) => { setNamedByKey(false); set({ name: v, key: keyIsAuto ? slugifyKey(v) : field.key }); }}
                    placeholder={t('studio_apps_tables.designer.name_placeholder', 'Amount')}
                    disabled={disabled}
                />
                {saved && !renaming ? (
                    <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_apps_tables.designer.column_name', 'Column name')}</span>
                        <div className="flex items-center gap-2">
                            <code className="min-w-0 flex-1 truncate rounded-md px-3 py-2 text-sm bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">{field.key}</code>
                            <button
                                type="button"
                                onClick={() => setRenaming(true)}
                                disabled={disabled}
                                className="shrink-0 rounded-md border px-2 py-1 text-xs disabled:opacity-50 border-[var(--border-default)] text-[var(--text-secondary)]"
                            >
                                {t('studio_apps_tables.designer.change', 'Change…')}
                            </button>
                        </div>
                        <span className="text-[11px] text-[var(--text-tertiary)]">{t('studio_apps_tables.designer.fixed', 'Fixed — the app already refers to this field by this name.')}</span>
                    </div>
                ) : (
                    <TextField
                        label={t('studio_apps_tables.designer.column_name', 'Column name')}
                        value={field.key}
                        onChange={(v) => {
                            const key = slugifyKey(v);
                            if (nameIsAuto) setNamedByKey(true);
                            set({ key, name: nameIsAuto ? (v.trim() ? nameFromKey(key) : '') : field.name });
                        }}
                        hint={saved ? undefined : t('studio_apps_tables.designer.column_hint', 'Used inside the app')}
                        placeholder={t('studio_apps_tables.designer.column_placeholder', 'amount')}
                        disabled={disabled}
                    />
                )}
            </div>

            {saved && renaming ? (
                <p
                    className="flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs [border-color:rgba(217,119,6,0.4)] [background:rgba(217,119,6,0.1)] [color:#d97706]!"
                >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                        {t('studio_apps_tables.designer.rename_warning', 'Changing this stops every form, list and chart that already uses this field from finding it — you will have to point each of them at the new name yourself.')}
                    </span>
                </p>
            ) : null}

            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-secondary)]">
                {t('studio_apps_tables.designer.type', 'Type')}
                <select
                    className={FIELD_CLS}
                    value={field.type || 'text'}
                    onChange={(e) => update(withAccessForType(withLinkType({ ...withTypeShape(withoutRules(field), e.target.value), ...typePatch(field, e.target.value) }, e.target.value)))}
                    disabled={disabled}
                    aria-label={t('studio_apps_tables.designer.field_type', 'Field type')}
                >
                    {typeOptions(t, field, saved, savedType).map((ft) => <option key={ft.value} value={ft.value}>{ft.label}</option>)}
                </select>
                <WholeNumberHint field={field} />
                {saved && field.type !== savedType && live ? <LiveTypeNotice field={field} live={live} /> : null}
                {saved && field.type !== savedType && !live ? (
                    <span className="text-[11px] font-normal text-[var(--text-tertiary)]">
                        {t('studio_apps_tables.designer.converts', 'Saving converts the existing values; you are asked first if some cannot be converted.')}
                    </span>
                ) : null}
            </label>

            {field.type === 'select' || field.type === 'multiselect' ? (
                <RepeatableList
                    items={Array.isArray(field.options) ? field.options : []}
                    onChange={(next) => set({ options: next })}
                    makeNew={() => ''}
                    label={t('studio_apps_tables.designer.choices', 'Choices')}
                    addLabel={t('studio_apps_tables.designer.add_choice', 'Add choice')}
                    itemLabel={(o) => optionLabel(o)}
                    renderItem={(option, updateOption, idx) => (
                        <input
                            className={FIELD_CLS}
                            value={optionLabel(option)}
                            onChange={(e) => updateOption(nextOption(option, e.target.value))}
                            placeholder={t('studio_apps_tables.designer.choice_placeholder', 'In progress')}
                            disabled={disabled}
                            aria-label={t('studio_apps_tables.designer.choice_n', 'Choice {n}', { n: idx + 1 })}
                            spellCheck={false}
                        />
                    )}
                />
            ) : null}

            {/* An autonumber is always unique and never required: the server fills it. A lookup or rollup is read-only. */}
            {field.type === 'autonumber' || isLinkType(field.type) ? null : <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" className={CHECK_CLS} checked={!!field.required} disabled={disabled}
                        onChange={(e) => set({ required: e.target.checked })} />
                    {t('studio_apps_tables.designer.required', 'Required')}
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" className={CHECK_CLS} checked={!!field.unique} disabled={disabled}
                        onChange={(e) => set({ unique: e.target.checked })} />
                    {t('studio_apps_tables.designer.unique', 'Unique')}
                </label>
                {ownStorage ? <FieldIndexToggles field={field} update={update} disabled={disabled} /> : null}
            </div>}
            {ownStorage && field.type !== 'autonumber' && !isLinkType(field.type) ? <FieldIndexHelp field={field} /> : null}

            {field.type === 'relation' ? (
                <div className="flex flex-col gap-2">
                    <label className="flex flex-col gap-1 text-xs font-medium text-[var(--text-secondary)]">
                        {t('studio_apps_tables.designer.related_table', 'Related table')}
                        <select
                            className={FIELD_CLS}
                            value={field.relation?.table || ''}
                            // Another table has other columns, so the old display column goes with the old table.
                            onChange={(e) => {
                                const { displayField: _drop, ...rest } = field.relation || {};
                                set({ relation: { ...rest, table: e.target.value } });
                            }}
                            disabled={disabled}
                            aria-label={t('studio_apps_tables.designer.related_table', 'Related table')}
                        >
                            <option value="">{t('studio_apps_tables.designer.choose_table', 'Choose a table…')}</option>
                            {(tables || []).filter((tb) => tb.id !== currentTableId).map((tb) => (
                                <option key={tb.id} value={tb.id}>{tb.name || tb.key}</option>
                            ))}
                        </select>
                    </label>
                    <RelationDisplayField field={field} set={set} tables={tables} disabled={disabled} />
                    <LinkedFieldEditor field={field} update={update} tables={tables} table={table} disabled={disabled} />
                </div>
            ) : isLinkType(field.type) ? (
                <LinkedFieldEditor field={field} update={update} tables={tables} table={table} disabled={disabled} />
            ) : field.type === 'computed' ? (
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_apps_tables.designer.computed_expr', 'Computed expression')}</span>
                    <FormulaField
                        value={field.computed?.expr || ''}
                        onChange={(expr: string) => set({ computed: { ...(field.computed || {}), expr } })}
                        placeholder={t('studio_apps_tables.designer.computed_placeholder', 'e.g. price * quantity')}
                        disabled={disabled}
                    />
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs text-[var(--text-secondary)]">
                        <input type="checkbox" className={CHECK_CLS} checked={field.computed?.stored === true} disabled={disabled}
                            onChange={(e) => set({ computed: { ...(field.computed || {}), stored: e.target.checked } })} />
                        {t('studio_apps_tables.designer.computed_stored', 'Save as a column (filter and sort on it)')}
                    </label>
                    {field.computed?.stored !== true && (
                        <p className="text-xs text-[var(--text-tertiary)]">
                            {t('studio_apps_computed.read_time_hint', 'Worked out every time a record is read, from this table’s own columns. You can show it, but not filter or sort on it.')}
                        </p>
                    )}
                </div>
            ) : field.type !== 'bool' && field.type !== 'file' && field.type !== 'autonumber' && !field.dynamicDefault ? (
                field.type === 'number' ? (
                    <LocaleNumberField
                        label={t('studio_apps_tables.designer.default', 'Default')}
                        value={typeof field.default === 'number' || typeof field.default === 'string' ? field.default : null}
                        integer={isWholeNumberField(field)}
                        onChange={(v) => set({ default: v })}
                        disabled={disabled}
                    />
                ) : (
                    <TextField
                        label={t('studio_apps_tables.designer.default', 'Default')}
                        value={field.default ?? ''}
                        onChange={(v) => set({ default: v || null })}
                        disabled={disabled}
                    />
                )
            ) : null}

            <FieldDisplayEditor field={field} update={update} disabled={disabled} />
            <FieldRulesEditor field={field} update={update} disabled={disabled} />
            {roles ? <FieldAccessEditor field={field} update={update} roles={roles} disabled={disabled} /> : null}
        </div>
    );
}

interface TableDesignerProps {
    table: ModelTable | null;
    tables?: ModelTable[] | null;
    savedTable?: ModelTable | null;
    onChange: (table: ModelTable) => void;
    /** The app's role keys, for the column rights of a field. Left out for a linked table (its rights live on the Studio table). */
    roles?: string[] | null;
    disabled?: boolean;
    /** Open this field and put the cursor in it (the data model's "Edit field"). */
    focusField?: FieldFocus | null;
    /** The app is live: a type change offers the safe route first. */
    live?: LiveTypeChange | null;
    /** The new fields of field changes on their way: they go with their change, so they have no Remove of their own. */
    changing?: ReadonlySet<string> | null;
}

function FieldSummary({ field, tables }: { field: ModelField; tables: ModelTable[] }) {
    const { t } = useTranslation();
    const type = isWholeNumberField(field) ? 'integer' : field.type || 'text';
    const target = type === 'relation' ? tables.find((table) => table.id === field.relation?.table) : null;
    const label = target?.name || fieldTypeWord(t, type);
    return (
        <span className="studio-field-meta">
            <code title={field.key}>{field.key}</code>
            <span className="studio-field-type" title={label}><FieldIcon type={type} />{label}</span>
            <span className="studio-field-flags">
                {field.required && <span>{t('studio_apps_tables.designer.required', 'Required')}</span>}
                {field.unique && <span>{t('studio_apps_tables.designer.unique', 'Unique')}</span>}
                {field.indexed === true && <span>{t('studio_workspace.indexed', 'Indexed')}</span>}
            </span>
        </span>
    );
}

export default function TableDesigner({ table, tables, savedTable = null, onChange, roles = null, disabled = false, focusField = null, live = null, changing = null }: TableDesignerProps) {
    const { t } = useTranslation();
    // Removing a saved field asks first (useFieldRemoval).
    const removal = useFieldRemoval(live?.kept);
    if (!table) return null;
    const set = (patch: Partial<ModelTable>) => onChange({ ...table, ...patch });
    const fields = Array.isArray(table.fields) ? table.fields : [];
    const savedFields = Array.isArray(savedTable?.fields) ? savedTable.fields : [];
    const savedTypeById = new Map(savedFields.map((f) => [f.id, f.type || 'text']));

    return (
        <div className="studio-field-editor flex flex-col gap-3">
            <TextField
                label={t('studio_apps_tables.designer.table_name', 'Table name')}
                value={table.name}
                onChange={(v) => set({ name: v })}
                hint={t('studio_apps_tables.designer.stored_as', 'Stored as: {key}', { key: table.key || '—' })}
                placeholder={t('studio_apps_tables.designer.table_placeholder', 'Invoices')}
                disabled={disabled}
            />

            <RepeatableList
                items={fields}
                itemMeta={(field) => <FieldSummary field={field} tables={tables || []} />}
                onChange={(next) => removal.apply(fields, next, savedTypeById, () => set({ fields: next }))}
                makeNew={() => ({ id: newFieldId(), key: '', name: '', type: 'text', required: false, unique: false })}
                label={t('studio_apps_tables.designer.fields', 'Fields')}
                addLabel={t('studio_apps_tables.designer.add_field', 'Add field')}
                collapsible
                openItem={focusField}
                itemLabel={(f) => (changing?.has(f.id || '')
                    ? t('studio_tests.fc_part_of_change', '{field} (part of a change on its way)', { field: f.name || f.key })
                    : f.name || f.key)}
                canRemove={(f) => !changing?.has(f.id || '')}
                renderItem={(field, update) => (
                    <FieldEditor
                        field={field}
                        update={update}
                        tables={tables}
                        currentTableId={table.id}
                        table={table}
                        saved={savedTypeById.has(field.id)}
                        savedType={savedTypeById.get(field.id)}
                        roles={table.source ? null : roles}
                        ownStorage={!table.source}
                        disabled={disabled}
                        live={table.source ? null : live}
                    />
                )}
            />
            {table.source ? null : <TableIndexesEditor table={table} onChange={onChange} disabled={disabled} />}
            {removal.confirmDialog}
        </div>
    );
}
