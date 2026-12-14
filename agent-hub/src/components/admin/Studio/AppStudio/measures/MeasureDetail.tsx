/**
 * The panel of one measure, on the right (ui/Drawer). A person changes it here by hand: its name,
 * what it does with the rows, of which table and field, over which date field and which rows
 * count (MeasureForm), with its numbers before saving (NumbersPreview). Saved through the data
 * model save (useModelSave); a removal names the screens and calculations that read it first.
 * A calculation is shown as it is and changes through the builder. Below: its format, the roles
 * that cannot see it (the server's answer), its time switches (TimeVariantSwitches) with the three
 * latest months of every switched-on figure (VariantTestTable), whose numbers open the rows behind
 * them (MeasureRowsPanel), and the variants earlier versions saved as views (VariantsSection).
 *
 * The drawer's head holds the ONE AI button, "Edit" ("Bewerken"), which drafts a request about
 * this measure in the builder chat with the measure as its context.
 */
import { useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import type { Measure, MeasureModel } from './measuresModel';
import { askAiText, formatText, hiddenFromRoles } from './measuresModel';
import { draftOf, draftProblems, formCanExpress, keptClauses, measureFromDraft, withMeasure } from './measureEdit';
import TimeVariantSwitches from './TimeVariantSwitches';
import VariantTestTable from './VariantTestTable';
import MeasureRowsPanel from './MeasureRowsPanel';
import type { Drill } from './MeasureRowsPanel';
import { calendarView } from './calendarModel';
import { switchesOf, withCalendarReady } from './timeVariantModel';
import type { MeasureDraft } from './measureEdit';
import { previewNumbers } from './measureApi';
import { previewPlan } from './measurePreview';
import { clauseSentences, roleNames, ruleInWords } from './ruleWords';
import MeasureDisplay from './MeasureDisplay';
import MeasureForm, { fnLabel } from './MeasureForm';
import NumbersPreview from './NumbersPreview';
import VariantsSection from './VariantsSection';
import useModelSave, { previewErrorText } from './useModelSave';
import useUnsavedGuard from './useUnsavedGuard';
import AckDialog from './AckDialog';
import { BlockedRemoval, RemoveDialog, useMeasureRemoval } from './MeasureRemoval';

export interface MeasureDetailProps {
    appId?: string | null;
    /** The measure to show, or null with `creating` for a new one. */
    measure: Measure | null;
    creating?: boolean;
    model: MeasureModel | null | undefined;
    /** The app's definition: what its screens read. */
    definition?: unknown;
    disabled?: boolean;
    onClose: () => void;
    /** The form a new measure starts from (a version of a measure: measureEdit.versionDraftOf). */
    template?: MeasureDraft | null;
    /** The rows to show when the panel opens (the list's current value). */
    initialDrill?: Drill | null;
    /** Start a new version of this measure (the list opens it in a new panel). */
    onAddVersion?: (parent: Measure) => void;
}

type Problem = ReturnType<typeof draftProblems>[number];

function Row({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-[var(--ui-text-muted)]">{label}</dt>
            <dd className="text-sm text-[var(--text-primary)] break-words">{children}</dd>
        </div>
    );
}

/**
 * The numbers of the draft before it is saved, a moment after the person stops typing: a saved
 * measure whose rule is unchanged as the screens read it, else its draft (measurePreview.ts).
 */
function useDraftPreview(appId: string | null, draft: MeasureDraft, model: MeasureModel | null | undefined, measure: Measure | null) {
    const byForm = formCanExpress(measure, model);
    const key = useDebouncedValue(JSON.stringify(previewPlan(draft, model, measure, { byForm })), 400);
    const plan = JSON.parse(key) as ReturnType<typeof previewPlan>;
    return useQuery({
        queryKey: ['studio-measure-preview', appId, key],
        queryFn: ({ signal }) => previewNumbers(String(appId), plan as NonNullable<typeof plan>, signal),
        enabled: !!appId && !!plan,
        retry: false,
        staleTime: 30_000,
    });
}

/** The numbers of the draft, or why there are none yet. */
function DraftNumbers({ appId, measure, model, draft, waiting, definition }: { definition: unknown; appId: string | null; measure: Measure | null; model: MeasureModel | null | undefined; draft: MeasureDraft; waiting: string | null }) {
    const { t } = useTranslation();
    const preview = useDraftPreview(appId, draft, model, measure);
    return (
        <NumbersPreview
            preview={preview.data}
            format={draft.format} definition={definition}
            loading={preview.isFetching}
            error={preview.isError ? previewErrorText(preview.error, t) : null}
            waiting={waiting}
        />
    );
}

/** The conditions the AI builder wrote that the form cannot show, read-only, with what to do to change them. */
function KeptRule({ measure, model }: { measure: Measure | null; model: MeasureModel | null | undefined }) {
    const { t } = useTranslation();
    const kept = keptClauses(measure);
    if (!measure || !kept.length) return null;
    const sentences = clauseSentences(kept, measure, model, t);
    return (
        <div className="flex flex-col gap-1" data-testid="measure-kept-rule">
            <span className="text-xs text-[var(--ui-text-muted)]">{t('studio_measures.kept_rules_title', 'And only rows where (written by the AI builder)')}</span>
            {sentences.length ? <ul className="flex flex-col gap-0.5 text-sm text-[var(--text-primary)]">{sentences.map((line, i) => <li key={i}>{line}</li>)}</ul> : null}
            <p className="text-xs text-[var(--ui-text-muted)]">{t('studio_measures.kept_rules_readonly', 'This form cannot change these conditions; they stay as they are when you save. Change them with Edit.')}</p>
        </div>
    );
}

function problemText(p: Problem, t: TranslateFn): string {
    if (p === 'name') return t('studio_measures.needs_name', 'Give the measure a name.');
    if (p === 'table') return t('studio_measures.needs_table', 'Pick the table it counts.');
    if (p === 'table_kind') return t('studio_measures.needs_model_table', 'A measure counts a model table or a table of this app, not loaded data as it came in. Pick another table.');
    if (p === 'field') return t('studio_measures.needs_field', 'Pick the field it reads.');
    if (p === 'date') return t('studio_measures.needs_date', 'Pick the date the time variants count over.');
    return t('studio_measures.needs_filter', 'Finish or remove the empty condition.');
}

/** What the form does not change: the format, the parameters and the roles that cannot see the measure. */
function MeasureFacts({ measure, model }: { measure: Measure; model: MeasureModel | null | undefined }) {
    const { t } = useTranslation();
    const hidden = hiddenFromRoles(measure, model);
    const params = Array.isArray(measure.params) ? measure.params : [];
    const format = formatText(measure.format, t);
    return (
        <dl className="flex flex-col gap-3">
            {format ? <Row label={t('studio_measures.format', 'Format')}>{format}</Row> : null}
            {params.length ? (
                <Row label={t('studio_measures.params', 'Parameters')}>
                    {params.map((p) => `${p.name} (${t('studio_measures.default_value', 'default {value}', { value: String(p.default ?? '') })})`).join(', ')}
                </Row>
            ) : null}
            <Row label={t('studio_measures.hidden_from', 'Hidden from')}>
                {hidden.length ? roleNames(hidden, model, t).join(', ') : t('studio_measures.visible_to_all', 'Every role that reads its table')}
            </Row>
        </dl>
    );
}

function KindLine({ measure }: { measure: Measure }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-2" data-testid="measure-detail-head">
            <span className="min-w-0 flex-1 truncate text-xs text-[var(--ui-text-muted)]">
                {measure.calc ? t('studio_measures.kind_calc', 'Calculation') : t('studio_measures.kind_base', 'Measure')}
            </span>
        </div>
    );
}

interface EditBodyProps { appId: string | null; measure: Measure | null; model: MeasureModel | null | undefined; definition: unknown; draft: MeasureDraft; editable: boolean; onDraft: (d: MeasureDraft) => void }

/** The form of a base measure with its numbers before saving, and its time switches. */
function EditBody({ appId, measure, model, definition, draft, editable, onDraft }: EditBodyProps) {
    const { t } = useTranslation();
    const problems = draftProblems(draft, model);
    const blocking = problems.find((p) => p !== 'name');
    return (
        <>
            <MeasureForm appId={appId} draft={draft} model={model} disabled={!editable} onChange={onDraft} />
            <MeasureDisplay format={draft.format} disabled={!editable} definition={definition} onChange={(format) => onDraft({ ...draft, format })} />
            <KeptRule measure={measure} model={model} />
            {problems.includes('name') && !blocking ? <p className="text-xs text-[var(--ui-text-muted)]">{problemText('name', t)}</p> : null}
            <DraftNumbers definition={definition} appId={appId} measure={measure} model={model} draft={draft} waiting={blocking ? problemText(blocking, t) : null} />
            <TimeVariantSwitches measure={measure} model={model} draft={draft} definition={definition} disabled={!editable} onDraft={onDraft} />
        </>
    );
}

/**
 * The three latest months with every switched-on figure (the draft's switches while the form
 * changes them, a version's parent's), and the rows behind a number of it.
 */
function FiguresAndRows({ appId, measure, model, draft, byForm, drill, onDrill }: { appId: string | null; measure: Measure; model: MeasureModel | null | undefined; draft: MeasureDraft; byForm: boolean; drill: Drill | null; onDrill: (d: Drill | null) => void }) {
    if (!appId) return null;
    const variants = measure.versionOf || !byForm ? switchesOf(measure, model) : draft.variants;
    return (
        <>
            {measure.calc ? null : <VariantTestTable appId={appId} measure={measure} model={model} variants={variants} onDrill={onDrill} />}
            {drill ? <MeasureRowsPanel key={JSON.stringify(drill.read)} appId={appId} drill={drill} onClose={() => onDrill(null)} /> : null}
        </>
    );
}

/** A measure the form cannot show as it is (a calculation, a row expression, the last value…): its rule, changed through the builder, and its numbers as the screens show them. */
function ReadOnlyBody({ appId, measure, model, definition }: { definition: unknown; appId: string | null; measure: Measure; model: MeasureModel | null | undefined }) {
    const { t } = useTranslation();
    return (
        <>
            <RuleFacts measure={measure} model={model} />
            <DraftNumbers definition={definition} appId={appId} measure={measure} model={model} draft={draftOf(measure, model)} waiting={null} />
        </>
    );
}

function RuleFacts({ measure, model }: { measure: Measure; model: MeasureModel | null | undefined }) {
    const { t } = useTranslation();
    const conditions = Array.isArray(measure.where) ? clauseSentences(measure.where, measure, model, t) : [];
    return (
        <dl className="flex flex-col gap-3" data-testid="measure-read-only">
            {measure.calc ? null : <Row label={t('studio_measures.what_it_does', 'What it does with the rows')}>{fnLabel(measure.agg?.fn || 'count', t)}</Row>}
            <Row label={measure.calc ? t('studio_measures.calc', 'Calculation') : t('studio_measures.rule', 'Rule')}>{measure.calc ? <code>{measure.calc}</code> : ruleInWords(measure, model, t)}</Row>
            {conditions.length ? <Row label={t('studio_measures.where', 'Only rows where')}>{conditions.join('; ')}</Row> : null}
            <p className="text-sm text-[var(--ui-text-muted)]">
                {measure.calc
                    ? t('studio_measures.calc_by_ai', 'A calculation combines other measures; change it with the AI builder.')
                    : t('studio_measures.rule_by_ai', 'The AI builder wrote a rule for this measure that this form cannot show; change it with the AI builder.')}
            </p>
        </dl>
    );
}

interface FooterProps { saving: boolean; canSave: boolean | null; canRemove: boolean; onSave: () => void; onRemove: () => void }

/** Save (absent while the form cannot change the measure) and Remove. */
function Footer({ saving, canSave, canRemove, onSave, onRemove }: FooterProps) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-2">
            {canSave === null ? null : <Button variant="primary" busy={saving} disabled={!canSave} onClick={onSave}>{t('studio_measures.save', 'Save')}</Button>}
            {canRemove ? <Button variant="danger" disabled={saving} onClick={onRemove}>{t('studio_measures.remove', 'Remove')}</Button> : null}
        </div>
    );
}

/** A saved measure: its kind and key above the form (or the calculation), its facts and variants below. */
function SavedParts({ appId, measure, model, definition, disabled, onAddVersion, children }: { appId: string | null; measure: Measure; model: MeasureModel | null | undefined; definition: unknown; disabled: boolean; onAddVersion?: (parent: Measure) => void; children: ReactNode }) {
    const { t } = useTranslation();
    return (
        <>
            <KindLine measure={measure} />
            {formCanExpress(measure, model) ? children : <ReadOnlyBody definition={definition} appId={appId} measure={measure} model={model} />}
            {onAddVersion && !measure.versionOf && !measure.calc && formCanExpress(measure, model) ? (
                <div><Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAddVersion(measure)}>{t('studio_measures.add_version', 'Add a version of this measure')}</Button></div>
            ) : null}
            <MeasureFacts measure={measure} model={model} />
            {measure.id && !measure.calc && appId ? <VariantsSection appId={appId} measure={measure} model={model} definition={definition} disabled={disabled} /> : null}
        </>
    );
}

/** The actions of the panel: save the draft, remove the measure (after the confirmation), draft a request in the chat. */
function useMeasureActions(appId: string | null, measure: Measure | null, model: MeasureModel | null | undefined, definition: unknown, onClose: () => void) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const saver = useModelSave(appId);
    const draftInChat = () => {
        if (measure) askAi(askAiText(measure, t), { kind: 'measure', measureId: measure.id || measure.key });
        else askAi(t('studio_measures.ask_ai_new', 'Make a measure: '));
        onClose();
    };
    const save = async (draft: MeasureDraft) => {
        const next = measureFromDraft(draft, measure, model);
        // A switch on an app without a calendar sets the calendar up in the same save.
        const calendar = draft.variants.length > 0 && !calendarView(model);
        if (await saver.save((m) => (calendar ? withCalendarReady(withMeasure(m, next), definition) : withMeasure(m, next)))) onClose();
    };
    const removal = useMeasureRemoval(appId, measure, model, definition, saver.save);
    const remove = async () => { if (await removal.remove()) onClose(); };
    const confirmAck = async () => { if (await saver.confirmAck()) onClose(); };
    return { saver, draftInChat, save, remove, readers: removal.readers, ownerVariants: removal.ownerVariants, removeError: removal.error, confirmAck };
}

/** Whether the panel offers changes at all: not while the editor is read-only. */
const canEdit = (disabled: boolean, appId: string | null): boolean => !disabled && !!appId;

/** Save: null (no button) while the form cannot change the measure, else whether the draft is complete. Remove: not while a calculation reads it, nor for a builder while it has variants. */
function footerState(byForm: boolean, draft: MeasureDraft, model: MeasureModel | null | undefined, measure: Measure | null, removal: { readers: { calcs: string[] } | null; ownerVariants: boolean }) {
    return { canSave: byForm ? draftProblems(draft, model).length === 0 : null, canRemove: !!measure?.id && !removal.readers?.calcs.length && !removal.ownerVariants };
}

function ErrorLine({ text }: { text: string | null }) {
    return text ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{text}</p> : null;
}

/** The draft the drawer opens with: a new version starts from its template, anything else from the measure. */
function startDraft(measure: MeasureDetailProps['measure'], model: MeasureDetailProps['model'], template: MeasureDraft | null | undefined): MeasureDraft {
    return !measure && template ? template : draftOf(measure, model);
}

/** A saved measure's parts around its form, then its figures and the rows behind them. */
function SavedBody({ children, draft, byForm, drill, onDrill, onAddVersion, guardRun, ...parts }: Omit<ComponentProps<typeof SavedParts>, 'children'> & {
    children: ReactNode; draft: MeasureDraft; byForm: boolean; drill: Drill | null; onDrill: (d: Drill | null) => void; guardRun: (go: () => void) => void;
}) {
    return (
        <>
            <SavedParts {...parts} onAddVersion={onAddVersion ? (p) => guardRun(() => onAddVersion(p)) : undefined}>{children}</SavedParts>
            <FiguresAndRows appId={parts.appId} measure={parts.measure} model={parts.model} draft={draft} byForm={byForm} drill={drill} onDrill={onDrill} />
        </>
    );
}

export default function MeasureDetail({ appId = null, measure, creating = false, model, definition, disabled = false, onClose, template, initialDrill, onAddVersion }: MeasureDetailProps) {
    const { t } = useTranslation();
    const [start] = useState<MeasureDraft>(() => startDraft(measure, model, template));
    const [drill, setDrill] = useState<Drill | null>(() => initialDrill ?? null);
    const [draft, setDraft] = useState<MeasureDraft>(start);
    const [confirmRemove, setConfirmRemove] = useState(false);
    const { saver, draftInChat, save, remove, readers, ownerVariants, removeError, confirmAck } = useMeasureActions(appId, measure, model, definition, onClose);
    // Closing, or handing the measure to the AI builder, with changes not saved asks first (useUnsavedGuard.tsx).
    const guard = useUnsavedGuard(JSON.stringify(draft) !== JSON.stringify(start));
    if (!measure && !creating) return null;
    const editable = canEdit(disabled, appId);
    const byForm = formCanExpress(measure, model);
    const title = measure?.name || measure?.key || t('studio_measures.new_title', 'New measure');
    const footer = editable
        ? <Footer saving={saver.saving} {...footerState(byForm, draft, model, measure, { readers, ownerVariants })} onSave={() => { void save(draft); }} onRemove={() => setConfirmRemove(true)} />
        : undefined;
    const form = <EditBody appId={appId} measure={measure} model={model} definition={definition} draft={draft} editable={editable && byForm} onDraft={(d) => { setDraft(d); saver.clearError(); }} />;
    return (
        <Drawer open size="wide" onClose={() => guard.run(onClose)} title={title} headerActions={<AskAiButton onClick={() => guard.run(draftInChat)} disabled={disabled}>{t('studio_measures.edit', 'Edit')}</AskAiButton>} footer={footer}>
            <div className="flex flex-col gap-4" data-testid="measure-detail">
                {measure ? (
                    <SavedBody appId={appId} measure={measure} model={model} definition={definition} disabled={!editable} draft={draft} byForm={byForm} drill={drill} onDrill={setDrill}
                        onAddVersion={onAddVersion} guardRun={guard.run}>{form}</SavedBody>
                ) : form}
                {editable ? <BlockedRemoval readers={readers} ownerVariants={ownerVariants} /> : null}
                <ErrorLine text={saver.error || removeError} />
            </div>
            <RemoveDialog
                open={confirmRemove}
                name={title}
                readers={readers}
                onConfirm={async () => { await remove(); setConfirmRemove(false); }}
                onCancel={() => setConfirmRemove(false)}
            />
            <AckDialog lines={saver.ack} onConfirm={confirmAck} onCancel={saver.cancelAck} />
            {guard.dialog}
        </Drawer>
    );
}
