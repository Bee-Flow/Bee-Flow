/**
 * The word for a field type as the tables panel shows it, in the person's language, for every
 * place that names a type outside the designer (the dialog of values that cannot be converted).
 * The keys are the designer's own (TableDesigner fieldTypes).
 */
import type { TranslateFn } from '@/hooks/useTranslation';

const TYPE_WORDS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    text: ['studio_apps_tables.designer.type_text', 'Text'],
    richtext: ['studio_apps_tables.designer.type_richtext', 'Rich text'],
    number: ['studio_apps_tables.designer.type_number', 'Number'],
    // A number field with subtype integer: what a conversion and a restore point call its type.
    integer: ['studio_tests.type_integer', 'Whole number'],
    date: ['studio_apps_tables.designer.type_date', 'Date'],
    datetime: ['studio_apps_tables.designer.type_datetime', 'Date & time'],
    bool: ['studio_apps_tables.designer.type_bool', 'Yes / no'],
    select: ['studio_apps_tables.designer.type_select', 'Select'],
    multiselect: ['studio_apps_tables.designer.type_multiselect', 'Multi-select'],
    relation: ['studio_apps_tables.designer.type_relation', 'Relation'],
    file: ['studio_apps_tables.designer.type_file', 'File'],
    computed: ['studio_apps_tables.designer.type_computed', 'Computed'],
    autonumber: ['studio_apps_fieldtypes.type_autonumber', 'Auto number'],
    json: ['studio_apps_fieldtypes.type_json', 'JSON'],
    user: ['studio_apps_fieldtypes.type_user', 'Person'],
    lookup: ['studio_apps_di.type_lookup', 'Lookup'],
    rollup: ['studio_apps_di.type_rollup', 'Rollup'],
});

/** The word for `type`; a type without one reads as itself. */
export function fieldTypeWord(t: TranslateFn, type: string): string {
    if (!Object.hasOwn(TYPE_WORDS, type)) return type;
    const [key, english] = TYPE_WORDS[type];
    return t(key, english);
}
