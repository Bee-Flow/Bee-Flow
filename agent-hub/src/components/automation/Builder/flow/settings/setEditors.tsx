// The "Edit data" (set) editor with its JSON-extract footer, extracted
// verbatim from SettingsForm.jsx.
import { appendKey } from '@shared/expr/path.mjs';
import { useMemo, useState, type JSX } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { walkPath } from '@/utils/bindingHelpers';
import { skipGroupOfStep } from '@/components/shared/statusTokens/statusTokens.helpers';
import { type RunStepLike } from '@/components/shared/statusTokens/statusTokens.types';
import { useBuilderConfirm } from '../../BuilderConfirmContext';
import JsonTreePicker from '../../mapping/JsonTreePicker';
import PathField from '../../mapping/PathField';
import { sampleToFields } from '../../mapping/upstream';
import { jsonPickBinding } from '../../mapping/valueParts';
import { VariablePickerProvider, useVariablePickerContext } from '../../mapping/VariablePickerContext';
import AccordionSection from '../AccordionSection';
import { humanizeFieldKey } from '../displayHelpers';
import { ForEachSection, FieldsSection, useElementSample, type StepEditorProps } from './collectionEditors';
import { SourceSummaryRow } from './collectionEditors/SourceSummaryRow';
import { useFormMode } from './formDensity';
import { FormRow, inputClass } from './formPrimitives';
import { parseSampleSource, suggestFieldName } from './ParseJsonFields';
import SetOperationsEditor from './SetOperationsEditor';
import type { AutoMapStep } from '../../mapping/autoMapInputs.types';
import type { FormRecord } from './formState/types';
import type { InputGroup } from '../../mapping/InputNodeSection';

/**
 * The "Edit data" (set) editor. Two modes, derived — never stored — from the
 * presence of `arrayRef` (the same convention the Condition node uses):
 *
 *   single — today's form, untouched: a fields map building one object.
 *   list   — the step works through an upstream table/list: a one-line
 *            source summary, per-row Fields with the row in scope as
 *            "Current row", and whole-table "Table tools" (number rows,
 *            shared IDs, rename/keep/remove, sort).
 *
 * Mode detection happens on wire (mapping/autoMapInputs.js) and stays
 * overridable under Advanced. `forEach` remains for legacy single-mode steps
 * only — in list mode it's superseded and cleared on save (formState.js).
 */
interface SetFieldsProps extends StepEditorProps {
    step: AutoMapStep;
    runStep?: RunStepLike | null;
}

function SetFields({ step, draft, set, groups = [], onFocusField, previewSample, errorSections = new Set(), runStep = null }: SetFieldsProps) {
    const { t } = useTranslation();
    const pickerCtx = useVariablePickerContext();
    // Simple mode = "only what you need". Which list this step walks through
    // is detected on wire and is right the overwhelming majority of the time,
    // so it belongs with the other overrides — UNLESS it's still unset, in
    // which case the step can't run and hiding the control would be a dead
    // end. Follows the user's MODE, not the window size.
    const compact = useFormMode() === 'simple';
    const listMode = typeof draft.arrayRef === 'string';
    const elementSample = useElementSample(listMode ? draft.arrayRef : '', previewSample);
    // A source that is SET but no longer found is as much a dead end as an
    // unset one, and in Simple mode Advanced is hidden, so the one control
    // that fixes it was out of reach (BFSF-363). Such a source is promoted
    // above the fields exactly like an unset one.
    const unresolved = listMode && sourceListUnresolved(draft.arrayRef, runStep, previewSample, groups);
    const sourceOnTop = listMode && (!draft.arrayRef || unresolved);

    // Scope the per-row field editors to the CURRENT ROW — the exact
    // RouteFields recipe: an `item` group so the {} picker offers "Current
    // row", plus a preview root so `item.*` refs/exprs resolve to examples.
    const itemScope = useMemo(() => {
        if (!listMode || elementSample == null) return null;
        const isObj = typeof elementSample === 'object' && !Array.isArray(elementSample);
        const itemGroup = {
            id: '__set_item',
            label: t('automation_canvas.current_row', 'Current row'),
            kind: 'loop',
            basePath: 'item',
            sample: elementSample,
            fields: isObj ? sampleToFields(elementSample, 'item') : [],
        };
        return {
            groups: [itemGroup, ...(pickerCtx.groups || [])],
            previewSample: { ...(previewSample || {}), item: elementSample, _index: 0 },
        };
    }, [listMode, elementSample, pickerCtx.groups, previewSample, t]);
    const effectivePreview = itemScope ? itemScope.previewSample : previewSample;

    // Columns BEFORE any table tool runs: the source row's own keys (a scalar
    // list reads as its `value` wrap — runtime row rule 1) plus the computed
    // fields above. Each op card then folds the EARLIER ops on top.
    const baseColumns = useMemo(() => {
        const cols: string[] = [];
        if (elementSample != null && typeof elementSample === 'object' && !Array.isArray(elementSample)) cols.push(...Object.keys(elementSample));
        else if (elementSample != null) cols.push('value');
        cols.push(...Object.keys(draft.fields || {}));
        return [...new Set(cols)];
    }, [elementSample, draft.fields]);
    const columnSamples = useMemo(() => {
        if (elementSample != null && typeof elementSample === 'object' && !Array.isArray(elementSample)) return elementSample as Record<string, unknown>;
        return elementSample != null ? { value: elementSample } : {};
    }, [elementSample]);

    const scoped = (node: JSX.Element) => (itemScope ? (
        <VariablePickerProvider
            groups={itemScope.groups}
            previewSample={itemScope.previewSample}
            stepLabelById={pickerCtx.stepLabelById}
        >
            {node}
        </VariablePickerProvider>
    ) : node);

    const ops = Array.isArray(draft.operations) ? draft.operations : [];
    const confirm = useBuilderConfirm();
    const listHint = t('automation_canvas.list_hint', 'This step calculates the fields for each row in the list.');
    const changeMode = async (items: boolean) => {
        if (items === listMode) return;
        if (!items && ops.length && !await confirm({
            title: t('automation_canvas.remove_tools_title', 'Remove table tools?'),
            description: t('automation_canvas.remove_tools_body', 'This step will run once for the whole input. Saving it will remove the table tools. Check any fields that use the current row.'),
            confirmLabel: t('automation_canvas.remove_tools_action', 'Remove table tools'),
            destructive: true,
        })) return;
        if (items && draft.forEach && !await confirm({
            title: t('automation_canvas.replace_each_title', 'Replace the current loop?'),
            description: t('automation_canvas.replace_each_body', 'The new list will replace “Run once per item” when you save. Check fields that use the old item.'),
            confirmLabel: t('automation_canvas.replace_each_action', 'Use a list'),
            destructive: true,
        })) return;
        set('arrayRef', items ? (step.arrayRef ?? '') : null);
    };

    return (
        <>
            {sourceOnTop && (
                <SourceSummaryRow
                    hint={unresolved
                        ? listHint
                        : t('automation_canvas.pick_source', 'Choose a list from a previous step to edit its rows.')}
                    warning={unresolved
                        ? t('automations.ndv.set_source_unresolved', 'This list was not found in the latest data, so this step had nothing to work through. Pick the list again, or re-run the step that produces it.')
                        : null}
                    source={draft.arrayRef}
                    maxItems={draft.maxItems}
                    onPatch={(p) => ('source' in p ? set('arrayRef', p.source) : set('maxItems', p.maxItems))}
                    groups={groups}
                    onFocusField={onFocusField}
                    previewSample={previewSample}
                />
            )}
            {scoped(
                <FieldsSection
                    draft={draft}
                    set={set}
                    stepType="set"
                    title={listMode ? t('automation_canvas.row_fields', 'Fields added to each row') : t('automations.output.mode_fields', 'Fields')}
                    hint={listMode
                        ? t('automation_canvas.row_fields_hint', 'Each row keeps its data. Reuse a column name to replace its value.')
                        : t('automation_canvas.single_fields_hint', 'Build one record by adding fields.')}
                    onFocusField={onFocusField}
                    previewSample={effectivePreview}
                    errorSections={errorSections}
                    inputProps={{
                        nameLabel: listMode ? t('automation_canvas.column_name', 'Column name') : t('automations.parse_json_fields.field_name', 'Field name'),
                        valueLabel: t('automation_canvas.what_goes_in', 'What goes in it'),
                        namePlaceholder: listMode ? t('automation_canvas.example_status', 'e.g. status') : t('automation_canvas.example_customer', 'e.g. customer'),
                        valuePlaceholder: t('automations.builder.type_a_value', 'Type a value…'),
                        allowRawValues: !compact,
                    }}
                    footer={(
                        <JsonExtractSection
                            draft={draft}
                            set={set}
                            listMode={listMode}
                            elementSample={elementSample}
                            previewSample={effectivePreview}
                        />
                    )}
                />,
            )}
            {listMode && (
                <AccordionSection stepType="set" sectionKey="table" title={t('automations.set_editors.table_tools', 'Table tools')} defaultOpen forceOpen={errorSections.has('table')}>
                    <p className="text-xs text-[var(--text-secondary)] mb-2">
                        {t('automations.set_editors.applied_to_the_whole_table_top', 'Applied to the whole table, top to bottom, after the fields above.')}
                    </p>
                    <SetOperationsEditor
                        ops={ops}
                        onChange={(next) => set('operations', next)}
                        baseColumns={baseColumns}
                        columnSamples={columnSamples}
                        onFocusField={onFocusField}
                    />
                </AccordionSection>
            )}
            <AccordionSection stepType="set" sectionKey="advanced" title={t('automations.set_editors.advanced', 'Advanced')} defaultOpen={!listMode && !!draft.forEach} forceOpen={errorSections.has('advanced')} hasContent={!listMode && !!draft.forEach}>
                <FormRow label={t('automations.set_editors.works_on', 'Works on')} hint={t('automations.set_editors.detected_from_the_step_above_override', 'Detected from the step above — override it here if the guess is wrong.')}>
                    <select
                        value={listMode ? 'items' : 'single'}
                        aria-label={t('automations.set_editors.works_on', 'Works on')}
                        onChange={(e) => void changeMode(e.target.value === 'items')}
                        className={inputClass()}
                    >
                        <option value="items">{t('automations.set_editors.each_row_of_a_list', 'Each row of a list')}</option>
                        <option value="single">{t('automations.set_editors.the_whole_run', 'The whole run')}</option>
                    </select>
                    {listMode && ops.length > 0 && (
                        <div className="mt-1 text-xs text-[var(--text-secondary)]">
                            {t('automations.set_editors.switching_to_the_whole_run_also', 'Switching to “The whole run” also removes the table tools.')}
                        </div>
                    )}
                </FormRow>
                {/* Which list this step walks lives HERE, not above the fields:
                    it is detected on wire, right nearly always, and reading
                    `steps.act_4d…output.results` taught the user nothing. The
                    summary names the step and the field; `change` reveals the
                    same path editor the other collection steps use. */}
                {listMode && !sourceOnTop && (
                    <SourceSummaryRow
                        hint={listHint}
                        source={draft.arrayRef}
                        maxItems={draft.maxItems}
                        onPatch={(p) => ('source' in p ? set('arrayRef', p.source) : set('maxItems', p.maxItems))}
                        groups={groups}
                        onFocusField={onFocusField}
                        previewSample={previewSample}
                    />
                )}
                {!listMode && <ForEachSection draft={draft} set={set} groups={groups} onFocusField={onFocusField} />}
                {listMode && step?.forEach && (
                    <div className="text-xs text-amber-800 dark:text-amber-400">
                        {t('automations.set_editors.list_mode_replaces_run_once_per', 'List mode replaces “Run once per item” — saving removes the old per-item setting.')}
                    </div>
                )}
            </AccordionSection>
        </>
    );
}

/**
 * Is this step's source list set but not found (BFSF-363)? Either signal:
 *
 *  - The step's own last run skipped because the list did not resolve. This
 *    is the one that counts: the editor preview can show a list the run
 *    itself never saw. The runner's code for it (`arrayref_unresolved`) is
 *    not persisted yet, so the row's shape answers (skipGroupOfStep): for
 *    Edit data the only skip that writes its sentence to `output.skipped`
 *    is that one.
 *  - Otherwise the preview: the step (or trigger) the path starts from has
 *    REAL data (a run or a pin, `hasRealData` on its group), and there is no
 *    list at the path. The preview root alone is no evidence: buildSampleRoot
 *    fills every upstream step from the catalog's design sample (`{}` at
 *    least), and a design sample that lacks the path says nothing about a
 *    run. A step whose upstream never ran is not flagged; there is nothing to
 *    compare against yet.
 */
function sourceListUnresolved(arrayRef: string, runStep: RunStepLike | null, previewSample: unknown, groups: InputGroup[]) {
    // The root regex below is linear: anchored, and its one repeat is a class
    // that excludes the '.' it must stop at, so a failed match backtracks once.
    const path = typeof arrayRef === 'string' ? arrayRef.trim() : ''; // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
    if (!path) return false;
    if (runStep?.status === 'skipped' && skipGroupOfStep(runStep) === 'no_work') return true;
    const root = /^(?:steps\.[^.[\]]+|trigger)\.output(?![A-Za-z0-9_$])/.exec(path);
    if (!root || !previewSample) return false;
    const ranUpstream = (groups || []).some(g => g?.hasRealData && g.basePath === root[0]);
    if (!ranUpstream) return false;
    return walkPath(root[0], previewSample) != null && !Array.isArray(walkPath(path, previewSample));
}

/**
 * "Some of this data is JSON text · Pick fields from it" — the Parse JSON
 * node's successor, folded into Edit data. Rendered only when an upstream
 * sample (or, in list mode, a field of the current row) is a string that
 * parses to a JSON object/array. A pick appends a field that reads it
 * (valueParts.jsonPickBinding): a plain path into the JSON text, which the run
 * reads as the value it encodes — one chip, any key — or, for JSON inside
 * prose, a `parseJson(<source>, "<path>")` expression. Deterministic, free at
 * run time, and visible/editable like any other field.
 */
interface JsonExtractSectionProps {
    draft: FormRecord;
    set: (key: string, value: unknown) => void;
    listMode: boolean;
    elementSample: unknown;
    previewSample: unknown;
}

/** Field names that most likely hold the JSON a step should parse. */
const PREFERRED_KEY = /body|content|text|json|payload|raw/i;

function JsonExtractSection({ draft, set, listMode, elementSample, previewSample }: JsonExtractSectionProps) {
    const { t } = useTranslation();
    const pickerCtx = useVariablePickerContext();
    const [open, setOpen] = useState(false);
    const [changing, setChanging] = useState(false);
    const [customSource, setCustomSource] = useState<string | null>(null);

    const jsonish = (v: unknown) => {
        if (typeof v !== 'string') return false;
        const parsed = parseSampleSource(v);
        return parsed !== undefined && parsed !== null && typeof parsed === 'object';
    };

    const candidates = useMemo(() => {
        const found: Array<{ path: string; label: string; preferred: boolean }> = [];
        if (listMode) {
            if (elementSample && typeof elementSample === 'object' && !Array.isArray(elementSample)) {
                for (const [k, v] of Object.entries(elementSample)) {
                    // The row's key written canonically: `item["raw-json"]`, not
                    // `item.raw-json`, which a formula reads as a subtraction.
                    if (jsonish(v)) found.push({ path: appendKey('item', k), label: t('automation_canvas.each_row_label', 'each row · {name}', { name: humanizeFieldKey(k) }), preferred: PREFERRED_KEY.test(k) });
                }
            }
        } else {
            // Nearest upstream step first (groups are in execution order).
            const gs = pickerCtx.groups || [];
            for (let i = gs.length - 1; i >= 0; i--) {
                const g = gs[i];
                for (const f of (g.fields || [])) {
                    if (jsonish(f.sample)) found.push({ path: f.path, label: `${g.label} · ${humanizeFieldKey(f.key)}`, preferred: PREFERRED_KEY.test(f.key) });
                    for (const c of (f.children || [])) {
                        if (jsonish(c.sample)) found.push({ path: c.path, label: `${g.label} · ${humanizeFieldKey(c.key)}`, preferred: PREFERRED_KEY.test(c.key) });
                    }
                }
            }
        }
        return found.sort((a, b) => (b.preferred ? 1 : 0) - (a.preferred ? 1 : 0));
    }, [listMode, elementSample, pickerCtx.groups, t]);

    const sourcePath = customSource ?? candidates[0]?.path ?? '';
    const sourceLabel = candidates.find(c => c.path === sourcePath)?.label || sourcePath;
    const sourceValue = useMemo(() => (sourcePath && previewSample ? walkPath(sourcePath, previewSample) : undefined), [sourcePath, previewSample]);
    const parsed = useMemo(() => (sourceValue === undefined ? undefined : parseSampleSource(sourceValue)), [sourceValue]);

    if (!candidates.length && customSource == null) return null;

    const addField = (relPath: string) => {
        const fields = draft.fields || {};
        const name = suggestFieldName(relPath, Object.keys(fields));
        set('fields', { ...fields, [name]: jsonPickBinding(sourcePath, relPath, sourceValue) });
    };

    if (!open) {
        return (
            <div className="mt-2 text-xs text-[var(--text-secondary)]">
                {t('automations.set_editors.some_of_this_data_is_json', 'Some of this data is JSON text ·')}{' '}
                <button type="button" onClick={() => setOpen(true)} className="min-h-7 text-[var(--accent)] hover:underline">
                    {t('automations.set_editors.pick_fields_from_it', 'Pick fields from it')}
                </button>
            </div>
        );
    }

    return (
        <div className="mt-2 rounded border border-[var(--border-default)] bg-[var(--bg-secondary)]/40 p-2 space-y-2">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <span className="truncate">{t('automations.set_editors.from', 'From')} <span className="text-[var(--text-primary)]">{sourceLabel}</span></span>
                <button type="button" aria-expanded={changing} onClick={() => setChanging(c => !c)} className="ml-auto min-h-7 shrink-0 text-xs text-[var(--accent)] hover:underline">
                    {changing ? t('automations.card.badge_done', 'done') : t('automations.builder.change_word', 'change')}
                </button>
                <button type="button" onClick={() => setOpen(false)} className="min-h-7 shrink-0 text-xs text-[var(--text-secondary)] hover:underline">
                    {t('automations.set_editors.hide', 'hide')}
                </button>
            </div>
            {changing && (
                <PathField
                    value={sourcePath}
                    onChange={(v: string) => setCustomSource(v)}
                    previewSample={previewSample}
                    placeholder={listMode ? 'item.body' : 'steps.step1.output.body'}
                />
            )}
            {parsed !== undefined ? (
                <>
                    <JsonTreePicker value={parsed} onPick={addField} />
                    <div className="text-xs text-[var(--text-secondary)]">
                        {t('automations.set_editors.click_a_value_to_add_it', 'Click a value to add it as a field. Extraction is exact and free — no AI involved.')}
                    </div>
                </>
            ) : (
                <div className="text-xs italic text-[var(--text-secondary)]">
                    {t('automations.set_editors.this_doesn_t_look_like_json', 'This doesn’t look like JSON text — pick another source.')}
                </div>
            )}
        </div>
    );
}

export { SetFields };
