// The data_extraction editor: which text to read, the field rows that ARE the
// step's output shape, and any extra guidance for the extraction model.
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import BindingField from '@/components/automation/Builder/mapping/BindingField';
import AccordionSection from '../../AccordionSection';
import { ConcurrencyField } from '../aiStepReliability/ConcurrencyField';
import { ForEachSection, RetrySection, retryIsSet, type StepEditorProps } from '../collectionEditors';
import ImageInputsSection from '../ImageInputsSection';
import { AMBER_NOTE, cardClass, hintTextClass, rowInputClass, textareaClass } from '../formPrimitives';
import {
    EXTRACTION_FIELD_TYPES, MAX_EXTRACTION_FIELDS, MAX_EXTRACTION_INSTRUCTIONS,
    coerceExtractionName, emptyExtractionField,
} from '../formState';
import type { ForEachConfig } from '@/components/automation/Builder/mapping/itemRefs';

/**
 * The Extract data editor: WHICH text, WHICH fields, and any extra guidance.
 *
 * No model, no tier, no tools, no output schema. The step runs on the one
 * extraction model the admin set (`data_extraction_model`, Admin → AI config),
 * and the field rows below ARE the output shape — mapping/upstream.js reads
 * them, so a downstream step can drag `datum` or `totaal` off the variable tree
 * the moment a row is named. Field names are coerced to lowercase snake as
 * they are typed (formState.coerceExtractionName): they become output keys,
 * and a name the server would refuse is never on screen to begin with.
 */
type DataExtractionFieldsProps = StepEditorProps;

function DataExtractionFields({ draft, set, groups = [], onFocusField, previewSample, errorSections = new Set() }: DataExtractionFieldsProps) {
    const { t } = useTranslation();
    const fields = Array.isArray(draft.fields) ? draft.fields : [];
    // "Run once per item" from a field lands here. Advanced stays closed: the
    // field itself says the step now runs per item, with Undo, and Advanced
    // shows "set" on its band.
    const requestForEach = React.useCallback((fe: ForEachConfig | null | undefined) => {
        set('forEach', fe ? { itemVar: 'item', maxIterations: 100, ...(draft.forEach || {}), ...fe } : null);
    }, [draft.forEach, set]);

    const updateField = (i: number, patch: { name: string; } | { type: string; } | { required: boolean; } | { description: string; }) => {
        const next = fields.slice();
        next[i] = { ...next[i], ...patch };
        set('fields', next);
    };
    const removeField = (i: number) => set('fields', fields.filter((_, idx) => idx !== i));
    const addField = () => { if (fields.length < MAX_EXTRACTION_FIELDS) set('fields', [...fields, emptyExtractionField()]); };
    // Order is the order the prompt lists the fields and the output panel
    // shows them, so it is the author's to arrange.
    const moveField = (i: number, dir: number) => {
        const j = i + dir;
        if (j < 0 || j >= fields.length) return;
        const next = fields.slice();
        [next[i], next[j]] = [next[j], next[i]];
        set('fields', next);
    };
    // A later row repeating an earlier name is not saved (formState drops it —
    // `fields_duplicate` is an integrity error); say so on the row itself.
    const firstIndexOfName = (name: string) => fields.findIndex(f => (f?.name || '') === name);

    const modelNote = t('automations.ndv.extraction.model_note', 'Runs on the extraction model set by your administrator');
    const fieldNameLabel = t('automations.ndv.extraction.field_name', 'Name');
    const fieldTypeLabel = t('automations.ndv.extraction.field_type', 'Type');
    const fieldDescLabel = t('automations.ndv.extraction.field_desc', 'What to look for');
    const requiredLabel = t('automations.ndv.extraction.required', 'Required');

    return (
        <>
            <AccordionSection stepType="data_extraction" sectionKey="source" title={t('automations.ndv.extraction.source', 'Text to read')} defaultOpen forceOpen={errorSections.has('source')}>
                {/* A sentence, not a labelled FormRow: the band already says
                    "Text to read", and the same words twice was the FieldsSection
                    lesson. */}
                <p className={`${hintTextClass()} mb-2`}>
                    {t('automations.data_extraction_fields.the_text_the_fields_are_read', 'The text the fields are read from — usually the output of the step that fetched the document or e-mail. Drag it in from the panel on the right.')}
                </p>
                <BindingField
                    value={draft.source}
                    onChange={(next) => set('source', next)}
                    required
                    placeholder={t('automations.data_extraction_fields.pick_a_value_from_an_earlier', 'Pick a value from an earlier step')}
                    onFocusField={onFocusField}
                    previewSample={previewSample}
                    expectShape="scalar"
                    expectKind="text"
                    // Not while the step already runs per item: a second list would orphan
                    // every field that reads the current one.
                    onRequestForEach={draft.forEach?.overRef ? null : requestForEach}
                />
                {/* The one thing about the model an author needs to know, and
                    the one thing they cannot change here. The config key sits
                    in the tooltip for whoever goes to set it. */}
                <p
                    className={`${hintTextClass()} mt-2`}
                    title={t('automations.data_extraction_fields.admin_ai_config_data_extraction_model', 'Admin → AI configuration → Models → Data extraction model (config key: data_extraction_model)')}
                    data-testid="extraction-model-note"
                >
                    {modelNote}
                </p>
            </AccordionSection>

            <ImageInputsSection stepType="data_extraction" images={Array.isArray(draft.images) ? draft.images : []} onChange={(next) => set('images', next)}
                onFocusField={onFocusField} previewSample={previewSample} forceOpen={errorSections.has('images')} />

            <AccordionSection stepType="data_extraction" sectionKey="fields" title={t('automations.ndv.extraction.fields', 'Fields to extract')} defaultOpen forceOpen={errorSections.has('fields')}>
                <p className={`${hintTextClass()} mb-2`}>
                    {t('automations.data_extraction_fields.one_row_per_value_to_pull', 'One row per value to pull out. The name becomes the output key the next steps bind to; the description tells the model what to look for. A field it cannot find comes back empty.')}
                </p>
                <div className="space-y-2">
                    {fields.map((f, i) => {
                        const name = f?.name || '';
                        const duplicate = !!name && firstIndexOfName(name) !== i;
                        return (
                            <div key={i} className={cardClass()} data-testid="extraction-field-row">
                                <div className="flex items-center gap-1.5">
                                    <input
                                        type="text"
                                        value={name}
                                        onChange={(e) => updateField(i, { name: coerceExtractionName(e.target.value) })}
                                        placeholder="invoice_date"
                                        aria-label={fieldNameLabel}
                                        className={rowInputClass('flex-1 min-w-0 font-mono', { invalid: duplicate })}
                                    />
                                    <select
                                        value={EXTRACTION_FIELD_TYPES.includes(f?.type) ? f.type : 'string'}
                                        onChange={(e) => updateField(i, { type: e.target.value })}
                                        aria-label={fieldTypeLabel}
                                        className={rowInputClass('px-1.5')}
                                    >
                                        {EXTRACTION_FIELD_TYPES.map(ty => <option key={ty} value={ty}>{ty}</option>)}
                                    </select>
                                    <label className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] whitespace-nowrap select-none">
                                        <input
                                            type="checkbox"
                                            checked={f?.required === true}
                                            onChange={(e) => updateField(i, { required: e.target.checked })}
                                            aria-label={`${requiredLabel} — ${name || fieldNameLabel}`}
                                        />
                                        {requiredLabel}
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => moveField(i, -1)}
                                        disabled={i === 0}
                                        title={t('automations.data_extraction_fields.move_up', 'Move up')}
                                        aria-label={t('automations.data_extraction_fields.move_up', 'Move up')}
                                        className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30"
                                    >
                                        <ChevronUp size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => moveField(i, 1)}
                                        disabled={i === fields.length - 1}
                                        title={t('automations.data_extraction_fields.move_down', 'Move down')}
                                        aria-label={t('automations.data_extraction_fields.move_down', 'Move down')}
                                        className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30"
                                    >
                                        <ChevronDown size={12} />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => removeField(i)}
                                        title={t('automations.data_extraction_fields.remove_field', 'Remove field')}
                                        aria-label={t('automations.data_extraction_fields.remove_field', 'Remove field')}
                                        className="p-1 rounded text-[var(--text-tertiary)] hover:text-red-500 hover:bg-red-500/10"
                                    >
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                                <input
                                    type="text"
                                    value={f?.description || ''}
                                    onChange={(e) => updateField(i, { description: e.target.value })}
                                    placeholder={t('automations.data_extraction_fields.the_invoice_date_usually_top_right', 'The invoice date, usually top right — written day first')}
                                    aria-label={fieldDescLabel}
                                    className={rowInputClass('w-full')}
                                />
                                {duplicate && (
                                    <div className={AMBER_NOTE}>
                                        {t('automations.data_extraction_fields.another_field_is_already_called', 'Another field is already called')} {name} {t('automations.data_extraction_fields.this_one_is_not_saved_until', '— this one is not saved until it has its own name.')}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
                <button
                    type="button"
                    onClick={addField}
                    disabled={fields.length >= MAX_EXTRACTION_FIELDS}
                    title={fields.length >= MAX_EXTRACTION_FIELDS ? `At most ${MAX_EXTRACTION_FIELDS} fields per step` : undefined}
                    className="mt-2 flex items-center gap-1 text-xs text-[var(--accent)] hover:opacity-80 transition disabled:opacity-40"
                >
                    <Plus size={12} /> {t('automations.ndv.extraction.add_field', 'Add field')}
                </button>
            </AccordionSection>

            <AccordionSection
                stepType="data_extraction" sectionKey="instructions" title={t('automations.ndv.extraction.instructions', 'Extra instructions')}
                defaultOpen={!!draft.instructions} forceOpen={errorSections.has('instructions')} hasContent={!!draft.instructions}
            >
                <p className={`${hintTextClass()} mb-2`}>
                    {t('automations.data_extraction_fields.optional_anything_the_model_should_know', 'Optional. Anything the model should know that the field descriptions do not say — the currency, the language, which of two dates counts.')}
                </p>
                <textarea
                    rows={3}
                    maxLength={MAX_EXTRACTION_INSTRUCTIONS}
                    value={draft.instructions || ''}
                    onChange={(e) => set('instructions', e.target.value)}
                    placeholder={t('automations.data_extraction_fields.amounts_are_in_euros_dates_are', 'Amounts are in euros. Dates are written day first.')}
                    aria-label={t('automations.ndv.extraction.instructions', 'Extra instructions')}
                    className={textareaClass()}
                />
            </AccordionSection>

            <AccordionSection stepType="data_extraction" sectionKey="advanced" title={t('automations.data_extraction_fields.advanced', 'Advanced')} defaultOpen={!!draft.forEach || retryIsSet(draft)} forceOpen={errorSections.has('advanced')} hasContent={!!draft.forEach || retryIsSet(draft)}>
                <ForEachSection draft={draft} set={set} groups={groups} onFocusField={onFocusField}>
                    <ConcurrencyField draft={draft} set={set} />
                </ForEachSection>
                <RetrySection draft={draft} set={set} />
            </AccordionSection>
        </>
    );
}

export { DataExtractionFields };
