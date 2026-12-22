import AnalysisSettings from '../../analytics/AnalysisSettings';
import { isAnalysis } from '../../analytics/config';
import { customField, patchField } from '../../analytics/stepConfig';
import { EXTENSION_STEP_KINDS, stepMeta } from '../stepKinds';
import { REFERENCE_FIELDS, type RefOption, type ReferenceKind } from '../stepReferences';
import useStepReferences from '../useStepReferences';
import DocumentFillFields from '../DocumentFillFields';
import useTranslation from '@/hooks/useTranslation';
import { useCatalogStepSpecs } from '../../inspector/panels/SpecPanel';
import type { AppAction, AppScreen } from '../../inspector/appDefinition';
import type { StepSettingsProps, FieldSpec, StepReferences } from '../StepSettings.types';
import { CANVAS_TYPES, AI_AUTHORED_TYPES, IGNORED_FIELDS } from './StepSettings.constants';
import { StepField } from './StepField';
import RecordTargetField from './RecordTargetField';
import SubmissionReferenceField from './SubmissionReferenceField';

/** update/delete_record: recordId | filter + limit are one "which rows" control (RecordTargetField). */
const RECORD_TARGET_KINDS = new Set(['update_record', 'delete_record']);
const RECORD_TARGET_FIELDS = new Set(['filter', 'limit', 'expectedUpdatedAt']);

/**
 * One step's settings, rendered FROM THE SPEC rather than hand-written per kind.
 *
 * There are eighteen step kinds. A bespoke editor each is eighteen places for a
 * field to go missing — which is how the inspector ended up able to author four
 * of the ten action kinds. The server already describes every field and its
 * type, so this walks that description and maps type → control. A field the
 * server adds gets an editor for free; a field it drops stops rendering.
 *
 * The types the canvas owns rather than this panel — `steps` and `switchCases`,
 * a container's children — are skipped here: they are the branches drawn on the
 * canvas, and editing them in a side panel would be a second, disagreeing way
 * to say the same thing.
 *
 * ── REFERENCES ARE PICKED, NEVER TYPED ──────────────────────────────
 * The server types every reference field as a plain `string`, because an id is
 * what goes over the wire. `screenId` was special-cased into a <select> for
 * exactly that reason ("A screen reference is a pick, never a typed id") — and
 * the other five were left as text boxes. So "Add a row" asked a bookkeeper to
 * type `tbl_9f3a2c`, "Open a dialog" wanted a node id, and "Run automation" wanted
 * a uuid. They are all pickers now, driven by one table (stepReferences.
 * REFERENCE_FIELDS) so a new reference field cannot land as a text box again.
 *
 * A reference whose target has been DELETED still shows its raw id, with a
 * warning — blanking it would hide the breakage from the only person who can
 * repair it.
 */

export default function StepSettings({ step, onChange, definition, node = null, screens = [], disabled = false, formFields = [], actionId = null }: StepSettingsProps) {
    const { t } = useTranslation();
    const stepSpecs = useCatalogStepSpecs();
    const references = useStepReferences(definition, actionId);
    if (!step) return null;
    const meta = stepMeta(step.kind, t);
    const spec = stepSpecs ? stepSpecs[step.kind] : null;
    const set = (patch: Partial<AppAction>) => onChange({ ...step, ...patch });

    if (!stepSpecs) {
        return <p className="text-xs text-[var(--text-secondary)]">{t('studio_apps_edit.step_settings.loading', 'Loading the step settings…')}</p>;
    }
    if (!spec) {
        return (
            <p className="text-xs text-[var(--text-secondary)]">
                {t('studio_apps_edit.step_settings.no_editor', 'This step type has no editor yet — it was written by the AI builder.')}
            </p>
        );
    }

    const fields = Object.entries(spec.fields as Record<string, FieldSpec>)
        .filter(([key, fs]) => !CANVAS_TYPES.has(fs.type) && !AI_AUTHORED_TYPES.has(fs.type)
            && !customField(step, key) && !IGNORED_FIELDS.has(`${step.kind}.${key}`)
            && !(step.kind === 'fill_document' && ['documentId','documentVersionId','values','sectionOverrides'].includes(key)));

    // The caller's screen list wins when it has one; it is the same
    // definition.screens either way, and passing it keeps the two existing call
    // sites working unchanged.
    const options = screens.length
        ? { ...references.options, screen: screens.filter((s): s is AppScreen & { id: string } => !!s?.id).map((s) => ({ id: s.id, label: s.name || s.id })) }
        : references.options;

    // A registry kind's own words and pick lists for its fields (flow/steps/<kind>.ts).
    const kindFields = Object.hasOwn(EXTENSION_STEP_KINDS, step.kind) ? EXTENSION_STEP_KINDS[step.kind].fields : undefined;

    return (
        <div className="flex flex-col gap-3" data-step-settings={step.kind}>
            <p className="text-xs text-[var(--text-secondary)]">{step.kind === 'code'
                ? t('studio_logic.calc_intro', 'Describe the calculation, choose the input values and name the result for later steps.')
                : meta.blurb}</p>
            {step.kind === 'fill_document' && <DocumentFillFields step={step} onChange={set} definition={definition} node={node} formFields={formFields} disabled={disabled}/>}

            <AnalysisSettings step={step} onChange={onChange} tables={references.tables}
                definition={definition} node={node} disabled={disabled} />

            {fields.map(([key, fs]) => (RECORD_TARGET_KINDS.has(step.kind) && RECORD_TARGET_FIELDS.has(key) ? null
                : RECORD_TARGET_KINDS.has(step.kind) && key === 'recordId' ? (
                    <RecordTargetField key={key} step={step} onChange={onChange} definition={definition} node={node} disabled={disabled} />
                ) : step.kind === 'transaction' && key === 'idempotencyKey' ? (
                    <SubmissionReferenceField key={key} step={step} onChange={onChange} definition={definition}
                        node={node} formFields={formFields} disabled={disabled} />
                ) : (
                <StepField
                    key={key}
                    fieldKey={key}
                    fs={fs}
                    value={step[key]}
                    step={step}
                    // A formula added after the base is optional: emptied, it leaves the step (an empty formula is no formula).
                    onChange={(v) => onChange(patchField(step, key, fs.type === 'formula' && fs.since && v === '' ? undefined : v))}
                    onStepChange={onChange}
                    definition={definition}
                    node={node}
                    options={optionsFor(options, key, kindFields?.[key]?.options)}
                    text={kindFields?.[key]}
                    references={references}
                    formFields={formFields}
                    disabled={disabled}
                />
            )))}

            {meta.server ? <ServerNotice kind={step.kind} /> : null}
        </div>
    );
}


function ServerNotice({ kind }: { kind: string }) {
    const { t } = useTranslation();
    let notice;
    if (kind === 'read_records_page') {
        notice = t('studio_apps_step_page.read_access', 'Each page includes only the rows and columns the current user can access.');
    } else if (kind === 'transaction') {
        notice = t('studio_apps_step_page.write_access', 'The server checks the current user’s access before saving the records.');
    } else if (isAnalysis(kind)) {
        notice = t('studio_analysis.rights');
    } else {
        notice = t('studio_apps_edit.step_settings.runs_on_server', 'Runs on the server, as the app’s owner — so it can reach data the person using the app cannot.');
    }
    return <p className="text-[11px] text-[var(--text-secondary)]">{notice}</p>;
}

/** The pick lists of one field: a field whose step kind names another list gets that one in place of its default. */
function optionsFor(options: Record<string, RefOption[]>, fieldKey: string, list: string | undefined): Record<string, RefOption[]> {
    const kind: ReferenceKind | undefined = REFERENCE_FIELDS[fieldKey];
    return list && kind ? { ...options, [kind]: options[list] ?? [] } : options;
}
