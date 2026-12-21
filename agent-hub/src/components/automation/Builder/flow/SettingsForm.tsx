import WebhookResponseFields from './settings/actionEditors/WebhookResponseFields';
import useSettingsDraft from './useSettingsDraft';
import { triggerName } from './triggerLabels';
import { RotateCcw, Save } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { isPrivacyStep } from './privacyModel';
import { isRouteStep } from './routeModel';
import { sectionsWithErrors } from './sectionForIssue';
import {
    IntegrationActionFields, LoopFields, ParallelFields, CodeFields, NotificationFields, GenerateDocumentFields,
    FillDocumentFields, SlideFields, PresentationFields,
    DataExtractionFields,
    HttpRequestFields, CallLayerFields, CallStepFields, LayerOutputFields, StopErrorFields,
    findActionAndSiblings,
} from './settings/actionEditors';
import { useVariablePickerContext } from '../mapping/VariablePickerContext';
import { emptySlotsIn } from '../mapping/boundPaths';
import { listAsForStepType, SlotListAsContext } from '../mapping/slotListAs';
import { AiStepFields } from './settings/aiStepEditors';
import { ApprovalFields } from './settings/approvalEditors';
import {
    DateTimeFields, WaitFields,
} from './settings/collectionEditors';
import DataStepFields, { DATA_STEP_TYPES } from './settings/DataStepFields';
import DatatableFields from './settings/datatableEditors';
import { sampleFromRunOf, type FlattenDraft } from './settings/flattenEditorModel';
import FlattenFields from './settings/FlattenFields';
import { useFormDensity, useFormMode } from './settings/formDensity';
import { inputClass, controlSurfaceClass, hintTextClass, ValidationLine } from './settings/formPrimitives';
import { defaultLabelPlaceholder } from './settings/formState';
import JsonConfigSection from './settings/JsonConfigEditor';
import KnowledgeWriteFields from './settings/knowledgeWriteEditors';
import ParseJsonFields from './settings/ParseJsonFields';
import { PrivacyShieldFields } from './settings/privacyEditors';
import ReturnToAppFields from './settings/returnToAppEditor';
import { RouteFields } from './settings/routeEditors';
import { SetFields } from './settings/setEditors';
import { TriggerFields, FormPageFields } from './settings/triggerEditors';
import { IconPicker } from './stepIcons';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import type { ActionCatalog } from './settings/actionEditors/integrationActionFields';
import type { SettingsFormProps } from './SettingsForm.types';

/**
 * Whether the Condition node may offer "is about" (the topic classifier), read
 * from the builder catalog: `{ available, reason }`, or null when the server
 * does not say (an older server), in which case the operator is not offered.
 */
function topicsCapability(catalog: ActionCatalog | null) {
    const flags = catalog?.flags;
    if (!flags || typeof flags.topics !== 'boolean') return null;
    return { available: flags.topics, reason: flags.topicsReason || null };
}
export { schemaToFields, fieldsToSchema } from './settings/formState';

export default function SettingsForm({
    step, modelTiers, stepIssues, saving, saveError, onPatch, embedded = false,
    onFocusField = null, previewSample = null, catalog = null, groups = [],
    // Whole automation document (incl. the root-only `layers` map).
    // Needed by CallLayerFields to derive a flowlet's live contract — the
    // scoped `definition` the inspector binds against has no layers map.
    rootDefinition = null,
    // The persisted automation row. Only the webhook trigger uses it, to show
    // that node's inbound URL inline instead of burying it in Settings
    // (BFSF-320). Null until the automation has been saved once.
    automation = null,
    // Published Steps catalog [{id,title,params,outputFields}] — CallStepFields
    // derives an external Step's contract from this (the Step lives in another
    // row, so there's no local layers entry to read).
    blocksCatalog = [],
    // For a switch node: the case names that currently have an outgoing edge
    // on the canvas (NodeDetailView derives it from definition.edges). The
    // Cases editor uses it to tell the user a rename keeps the connection and
    // a removal drops it (node-audit B1).
    wiredCaseNames = null,
    // This step's outgoing edges — the Privacy Shield mode selector needs them
    // to say which connections a mode switch would cost before it happens.
    stepEdges = [],
    // True when the edited node lives in definition.triggers[] (a SECONDARY
    // trigger) — only webhook/app_event are legal there, so the kind <select>
    // must not offer the four kinds the validator hard-rejects (C7).
    isSecondaryTrigger = false,
    // (answers) => Promise — supplied ONLY by the NDV on a form TRIGGER, and
    // only where a run can actually be started. It makes the form preview below
    // submittable: the answers become the run's triggerPayload (BFSF-408a).
    // Absent everywhere else, which is what keeps the identical preview on a
    // `form_page` step inert.
    onTestSubmit = null,
    // Renaming a form question's binding name rewrites the whole definition, so
    // it is handed down from the shell that owns it — see FormBuilderFields.
    onRenameField = null,
    // { pages, savePage, onTestForm } — the whole automation's form pages, for the full-screen form editor (null where the shell cannot supply it).
    formEditor = null,
    // (step) => boolean|undefined — insert a step BEFORE this one and re-point
    // the connections. Same shape and same reason as onRenameField above: it
    // rewrites the graph, so it comes from the shell that owns the definition,
    // and the control that offers it is simply not rendered when it is null
    // (Condition node → RouteFields → RouteAssist's semantic handoff).
    onInsertUpstreamStep = null,
    // A Condition working through a list: the next steps that still read that
    // list, and the fix that re-points them (useNodeDetailData's routeFollow;
    // null everywhere else). Same reason as above: the fix rewrites the graph.
    routeFollow = null,
    // A Condition deciding once for the whole run that reads a list as a
    // whole: the lists and the loops after it (useNodeDetailData's wholeRun).
    wholeRun = null,
    // Optional host content for the left of the action bar. The quick NDV puts
    // its "In … → Out …" summary here so the dialog ends in one footer instead
    // of stacking a second chrome bar underneath this one. Null everywhere
    // else, including the SettingsForm nested inside a loop body.
    footerLeft = null,
    // The small dialog's footer has room for one line and no more, so it drops
    // the autosave note that the full drawer keeps. Density, not content: the
    // note is still true in both.
    compactFooter = false,
    // (stepId) => void — open this step's contents on the canvas instead.
    // Only a Loop uses it today; supplied by BuildTab, absent everywhere the
    // canvas is not in view (the nested form inside LoopBodyEditor, tests), and
    // the button is simply not rendered then.
    onExpandOnCanvas = null,
    // This step's latest recorded run row, when there is one (the NDV has it).
    // Edit data reads it to tell a source list that no longer resolves from
    // one that is fine (BFSF-363). Null everywhere else.
    runStep = null,
}: SettingsFormProps) {
    const { draft, setDraft, set, setNested, dirty, reset, onSave } = useSettingsDraft({ step, onPatch, saving, saveError, embedded });
    const { density } = useFormDensity();
    const formMode = useFormMode();
    const { t } = useTranslation();

    const mainFlow = useVariablePickerContext().definition?.trigger?.kind !== 'layer_input' && !embedded;

    // Which accordion sections hold a validation error — those are forced
    // open so an error is never hidden behind a collapsed section. Cheap
    // enough to compute each render (the React Compiler memoizes it).
    const errorSections = sectionsWithErrors(step, stepIssues);

    // The footer's "1 field still empty" count. Read off the DRAFT (what is on
    // screen), merged onto the step so a slot the draft does not carry — a
    // required tool parameter nobody has touched — still counts. The tool's
    // schema is resolved the same way the Inputs editor resolves it, so the
    // two always agree on which parameters are required.
    const emptySlots = useMemo(() => {
        const tool = draft.tool || step?.tool;
        const inputSchema = tool
            ? findActionAndSiblings(catalog, tool, draft.appId || step?.appId).action?.inputSchema || null
            : null;
        // A tool step whose schema did NOT resolve is a step this count cannot
        // finish: the required parameters are exactly the slots that leave no
        // trace when unfilled. That happens for real — the catalog fetch is
        // fire-and-forget on both sites (BuildTab, NodeDetailView) and stays
        // null for the session after a 401 — and counted silently it reads as
        // "nothing wrong". The footer says so instead.
        const schemaKnown = !tool || !!inputSchema;
        return emptySlotsIn({ ...step, ...draft }, { inputSchema, schemaKnown });
    }, [step, draft, catalog]);

    // `@container/ndvset`: the footer fits itself to the settings column, not the window.
    // SlotListAsContext: how THIS step's run writes a list into its inputs'
    // text (JSON for tool, AI, code, table and HTTP steps), so every value
    // editor below previews what the step will actually receive.
    return (
        <SlotListAsContext.Provider value={listAsForStepType(step?.type)}>
        <div className="@container/ndvset flex-1 min-h-0 flex flex-col">
            <StepFindings issues={stepIssues} />

            {/* space-y-4 between sections against space-y-2.5 within one (the
                rail in CollapsibleSection) — grouping by proximity, which the
                surface tokens are too close together to carry on their own.
                On a wide screen the form keeps a readable measure, centred,
                instead of stretching every field across it. */}
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3 space-y-3 [&>*]:max-w-[1040px] [&>*]:mx-auto">
                {/* The step's name and symbol on ONE line, without a heading of
                    its own: the panel header already names the step, and the
                    field says what it is (its placeholder and accessible name). */}
                <div className="flex items-center gap-2" title={t('automations.settings_form.a_name_and_an_optional_symbol', 'A name and an optional symbol for this step, shown on its node.')}>
                    <IconPicker
                        value={draft.icon || ''}
                        onChange={(name) => set('icon', name)}
                        title={t('automations.settings_form.choose_a_symbol_for_this_step', 'Choose a symbol for this step')}
                    />
                    <input
                        type="text"
                        value={step.type === 'trigger' && draft.label ? triggerName({ kind: draft.kind, label: draft.label }, t) : draft.label || ''}
                        onChange={(e) => set('label', e.target.value)}
                        placeholder={step.type === 'trigger' ? triggerName({ kind: draft.kind }, t) : defaultLabelPlaceholder(step)}
                        aria-label={t('automations.settings_form.step_name', 'Step name')}
                        className={inputClass() + ' flex-1'}
                    />
                </div>

                {step.type === 'trigger' && (
                    <TriggerFields draft={draft} set={set} setNested={setNested} errorSections={errorSections} catalog={catalog} automation={automation} stepId={step.id} isSecondaryTrigger={isSecondaryTrigger} onTestSubmit={onTestSubmit} onRenameField={onRenameField} formEditor={formEditor} />
                )}

                {step.type === 'ai_step' && (
                    <AiStepFields
                        draft={draft} set={set} modelTiers={modelTiers}
                        catalog={catalog} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections} runStep={runStep} stepIssues={stepIssues}
                    />
                )}

                {step.type === 'integration_action' && (
                    <IntegrationActionFields
                        step={step} draft={draft} set={set}
                        catalog={catalog} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections} runStep={runStep}
                    />
                )}

                {/* If / Switch / Filter (route) / Filter (collection) are one
                    node with one editor — see flow/routeModel.js. */}
                {isRouteStep(step) && (
                    <RouteFields
                        step={step} draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections} wiredCaseNames={wiredCaseNames}
                        onInsertUpstreamStep={onInsertUpstreamStep}
                        routeFollow={routeFollow} wholeRun={wholeRun}
                        topics={topicsCapability(catalog)}
                    />
                )}

                {step.type === 'parallel' && (
                    <ParallelFields
                        id={step.id} draft={draft} set={set} groups={groups} onFocusField={onFocusField}
                        previewSample={previewSample} catalog={catalog} modelTiers={modelTiers}
                        rootDefinition={rootDefinition} blocksCatalog={blocksCatalog}
                        errorSections={errorSections} embedded={embedded}
                    />
                )}

                {step.type === 'loop' && (
                    <LoopFields
                        draft={draft} set={set}
                        groups={groups} onFocusField={onFocusField}
                        previewSample={previewSample} catalog={catalog}
                        modelTiers={modelTiers} rootDefinition={rootDefinition}
                        blocksCatalog={blocksCatalog}
                        errorSections={errorSections}
                        onExpandOnCanvas={onExpandOnCanvas ? () => onExpandOnCanvas(step.id) : null}
                    />
                )}

                {step.type === 'code' && (
                    <CodeFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}

                {step.type === 'notification' && (
                    <NotificationFields
                        draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'http_request' && (
                    <HttpRequestFields mainFlow={mainFlow}
                        draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections} catalog={catalog}
                    />
                )}

                {step.type === 'generate_document' && (
                    <GenerateDocumentFields
                        draft={draft} set={set}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'fill_document' && (
                    <FillDocumentFields
                        draft={draft} set={set}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'slide' && (
                    <SlideFields
                        draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'presentation' && (
                    <PresentationFields
                        draft={draft} set={set}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'data_extraction' && (
                    <DataExtractionFields
                        draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections}
                    />
                )}

                {step.type === 'call_layer' && (
                    <CallLayerFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} rootDefinition={rootDefinition} errorSections={errorSections} />
                )}
                {step.type === 'call_block' && (
                    <CallStepFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} blocksCatalog={blocksCatalog} errorSections={errorSections} />
                )}
                {step.type === 'layer_output' && (
                    <LayerOutputFields draft={draft} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}

                {step.type === 'set' && (
                    <SetFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} runStep={runStep} />
                )}
                {step.type === 'parse_json' && (
                    <ParseJsonFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}
                {step.type === 'datetime' && (
                    <DateTimeFields draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}
                {step.type === 'webhook_response' && (
                    <WebhookResponseFields draft={draft} set={set} errorSections={errorSections} />
                )}
                {step.type === 'wait' && (
                    <WaitFields durationOnly={!mainFlow || !!step.forEach} draft={draft} set={set} errorSections={errorSections} />
                )}
                {step.type === 'approval' && (
                    <ApprovalFields draft={draft} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}
                {isPrivacyStep(step) && (
                    <PrivacyShieldFields
                        step={step} draft={draft} set={set} groups={groups}
                        onFocusField={onFocusField} previewSample={previewSample}
                        errorSections={errorSections} stepEdges={stepEdges}
                    />
                )}
                {step.type === 'stop_error' && (
                    <StopErrorFields draft={draft} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}
                {step.type === 'return_to_app' && (
                    <ReturnToAppFields draft={draft} set={set} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} />
                )}
                {step.type === 'form_page' && (
                    <FormPageFields draft={draft} set={set} stepId={step.id} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} onRenameField={onRenameField} formEditor={formEditor} />
                )}
                {step.type === 'flatten' && (
                    <FlattenFields draft={draft as FlattenDraft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} sampleFromRun={sampleFromRunOf(groups, draft.arrayRef)} errorSections={errorSections} />
                )}
                {DATA_STEP_TYPES.has(step.type) && (
                    <DataStepFields step={step} draft={draft} set={set} groups={groups} onFocusField={onFocusField} previewSample={previewSample} errorSections={errorSections} automationId={automation?.id ?? null} />
                )}
                {step.type === 'datatable' && (
                    <DatatableFields
                        draft={draft} set={set} groups={groups} onFocusField={onFocusField}
                        previewSample={previewSample} errorSections={errorSections} catalog={catalog}
                    />
                )}
                {step.type === 'knowledge_write' && (
                    <KnowledgeWriteFields
                        draft={draft} set={set} groups={groups} onFocusField={onFocusField}
                        previewSample={previewSample} errorSections={errorSections} catalog={catalog}
                    />
                )}

                {/* Not in Simple mode: that view's whole point is that it
                    doesn't talk about JSON. BFSF-481: the sentence used to be
                    dead text naming a view that did not exist; now it IS the
                    control. */}
                {formMode !== 'simple' && (
                    <JsonConfigSection draft={draft} onApply={setDraft} />
                )}
            </div>

            {saveError && (
                <div className="flex-shrink-0 px-3 py-2 text-xs text-[var(--error-ink)] border-t border-[var(--border-default)] bg-red-500/5">
                    {saveError}
                </div>
            )}
            {!embedded && <SettingsFormSection footerLeft={footerLeft} emptySlots={emptySlots} t={t} compactFooter={compactFooter} reset={reset} dirty={dirty} saving={saving} onSave={onSave} />}
        </div>
        </SlotListAsContext.Provider>
    );
}


function SettingsFormSection({ footerLeft, emptySlots, t, compactFooter, reset, dirty, saving, onSave }: { footerLeft: ReactNode; emptySlots: { declared: number; empty: number; keys: string[]; unknown: boolean; }; t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; compactFooter: boolean; reset: () => void; dirty: boolean; saving: boolean | undefined; onSave: () => Promise<void>; }) {
    return <div className="flex-shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 border-t border-[var(--border-default)] bg-[var(--bg-secondary)] text-[11px] whitespace-nowrap">
        {footerLeft}
        {/* "1 field still empty" (artboard 2b) — the INVERSE of
            boundPaths over the slots this step declares, counted on the
            live DRAFT so it updates while you fill things in rather
            than after a save. Silent at zero: a form with nothing wrong
            should say nothing. */}
        {emptySlots.unknown ? (
            /* "I cannot check" — never silence, and never a number.
               The tool's own parameter list is missing, so the count
               below would be of the slots that happen to be written
               down, which for an untouched step is none at all. Its
               own wording and its own colour, so it cannot be read as
               "nothing wrong" (which is what silence means here). */
            <span
                className="shrink-0 px-[7px] rounded-full border font-semibold leading-[18px] border-[var(--warning)] text-[var(--warning-ink)]"
                title={t('automations.builder.fields_unknown_hint', 'This step\u2019s tool details could not be loaded, so its required fields cannot be checked. Reload the page to try again.')}
                data-testid="settings-empty-slots-unknown"
            >
                {t('automations.builder.fields_unknown', 'Cannot check the fields')}
            </span>
        ) : emptySlots.empty > 0 && (
            <span
                className="shrink-0 px-[7px] rounded-full border font-semibold leading-[18px] border-[var(--error)] text-[var(--error)]"
                title={emptySlots.keys.join(', ')}
                data-testid="settings-empty-slots"
            >
                {emptySlots.empty === 1
                    ? t('automations.builder.one_field_empty', '1 field still empty')
                    : t('automations.builder.n_fields_empty', '{n} fields still empty', { n: emptySlots.empty })}
            </span>
        )}
        <div className="ml-auto shrink-0 flex items-center gap-2">
            {/* Autosave is the real save path; say so, or the Save
            button implies edits are lost without it. It stays as
            the immediate-save escape (and the tests' landmark —
            its text is queried by name across 10 suites). */}
            {/* Quiet, so it is the first to go where the column is narrow:
            the header's save chip says the same. */}
            {!compactFooter && (
                <span className={`${hintTextClass()} text-[var(--text-secondary)] @max-[950px]/ndvset:hidden`}>
                    {t('automations.builder.autosave_note', 'Changes save automatically.')}
                </span>
            )}
            <button
                type="button"
                onClick={reset}
                title={t('automations.builder.undo_changes', 'Undo changes')}
                disabled={!dirty || saving}
                className="flex items-center gap-1.5 px-3 py-1 text-xs rounded text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-40 transition"
            >
                <RotateCcw size={12} /> <span className="@max-[620px]/ndvset:sr-only">{t('automations.builder.undo_changes', 'Undo changes')}</span>
            </button>
            <button
                type="button"
                onClick={onSave}
                disabled={!dirty || saving}
                className={controlSurfaceClass('flex items-center gap-1.5 px-3 py-1 text-xs hover:bg-[var(--bg-tertiary)] disabled:opacity-40')}
            >
                <Save size={12} /> {saving ? t('automations.header.saving', 'Saving…') : t('common.save', 'Save')}
            </button>
        </div>
    </div>;
}

/** A long list of findings must leave the actual editor reachable. */
function StepFindings({ issues }: { issues: SettingsFormProps['stepIssues'] }) {
    const { t } = useTranslation();
    const blocks = issues.warnings.filter((w) => w.blockedAt === 'activate');
    const advice = issues.warnings.filter((w) => w.blockedAt !== 'activate');
    if (!issues.errors.length && !issues.warnings.length) return null;
    const groups = [
        { records: issues.errors, title: t('automations.builder.fix_before_run', 'Fix this before the automation can run:'), ink: 'text-[var(--error-ink)]' },
        { records: blocks, title: t('automations.issue.before_activation', 'Before going live'), ink: 'text-[var(--warning-ink)]' },
        { records: advice, title: t('automations.builder.worth_checking', 'Worth checking:'), ink: 'text-[var(--warning-ink)]' },
    ];
    return (
        <div role="region" aria-label={t('automation_canvas.step_issues', 'Step checks')}
            className="shrink-0 max-h-[30%] overflow-y-auto custom-scrollbar px-3 py-2 border-b border-[var(--border-default)]">
            {groups.map(({ records, title, ink }) => records.length > 0 && (
                <details key={title} open className="mt-1 first:mt-0">
                    <summary className={`text-xs font-semibold mb-0.5 cursor-pointer select-none rounded-sm ${ink}`}>
                        {title} <span className="font-medium tabular-nums">({records.length})</span>
                    </summary>
                    {records.map((record, i) => <ValidationLine key={i} record={record} />)}
                </details>
            ))}
        </div>
    );
}
