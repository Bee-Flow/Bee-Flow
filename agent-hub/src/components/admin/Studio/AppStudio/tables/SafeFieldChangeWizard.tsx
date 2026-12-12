import { useState } from 'react';

import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';

import { sayMsg } from '../tests/sayMsg';
import { FILLABLE_TYPES, fieldChangeApi } from './fieldChangeApi';
import type { FieldChange, FieldChangeProposal } from './fieldChangeApi';
import { placeText, refusalText } from './fieldChangeText';
import { fieldTypeWord } from './fieldTypeWords';
import { InPlaceNotice } from './MigrationPreviewDialog';
import type { ModelField, ModelTable } from './tablesManagerModel';
import type { GoLivePolicy } from '../tests/goLiveApi';
import { PanelCodeRebuildCue } from '../code/CodeRebuildCue';

/**
 * "Change a field safely": a panel on the right, shaped like the split wizard. (1) what changes:
 * the field, a new type, required, unique; (2) the steps of the change route with their counts
 * (rows, values, those that do not fit, places in the app), nothing written; (3) the owner starts
 * it: a new field next to the old one, kept current by a rule, filled by a job, while the live
 * version keeps working. The switch, the publication and the finish follow in the table panel.
 * Outside `block` the owner may change the field in place instead: the panel then says that this
 * is live as soon as the data model is saved. When the app's code was built for an older data model
 * (the change's publication would be refused for it), the panel says so with the button that builds
 * it again (code/CodeRebuildCue.tsx). Everything is said in the
 * person's language: types by the designer's words, fields by their names, the places that read
 * the field by theirs (and why the switch cannot move one).
 */

export interface SafeFieldChangeWizardProps {
    appId: string;
    table: ModelTable;
    fieldId?: string | null;
    /** The type picked in the designer: the panel starts from it. */
    toType?: string;
    policy: GoLivePolicy | null;
    /**
     * The draft holds unsaved changes. Starting the route saves the model on the server and loads it
     * again, which would drop them: the panel asks to save them first.
     */
    dirty?: boolean;
    /** The change in place, into the draft model (saved with Save changes). */
    onInPlace?: (tableId: string, fieldId: string, change: FieldChange) => void;
    onStarted: () => void;
    onClose: () => void;
}

type Step = 1 | 2;

function changeOf(field: ModelField | undefined, type: string, required: boolean, unique: boolean): FieldChange {
    const out: FieldChange = {};
    if (type && type !== field?.type) out.type = type;
    if (required !== !!field?.required) out.required = required;
    if (unique !== !!field?.unique) out.unique = unique;
    return out;
}

const nameOfField = (field: ModelField | undefined): string => field?.name || field?.key || '';

/** The change as it is started: the new field named in the person's language ("Amount (new)"). */
function startedChange(t: TranslateFn, field: ModelField | undefined, change: FieldChange): FieldChange {
    return { ...change, name: t('studio_tests.fc_new_name', '{name} (new)', { name: nameOfField(field) }) };
}

function ChangeForm({ w }: { w: Wizard }) {
    const { t } = useTranslation();
    const fields = (w.table.fields || []).filter((f) => f.id);
    return (
        <div className="flex flex-col gap-3 text-sm">
            <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('studio_tests.fc_field', 'Field')}</span>
                <select value={w.fieldId} onChange={(e) => w.pickField(e.target.value)} className="rounded-md border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1.5 text-[var(--text-primary)]">
                    {fields.map((f) => <option key={f.id} value={f.id}>{f.name || f.key}</option>)}
                </select>
            </label>
            <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('studio_tests.fc_type', 'New type')}</span>
                <select value={w.type} onChange={(e) => w.setType(e.target.value)} className="rounded-md border border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1.5 text-[var(--text-primary)]">
                    {FILLABLE_TYPES.map((type) => <option key={type} value={type}>{fieldTypeWord(t, type)}</option>)}
                </select>
            </label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={w.required} onChange={(e) => w.setRequired(e.target.checked)} />{t('studio_tests.fc_required', 'Required')}</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={w.unique} onChange={(e) => w.setUnique(e.target.checked)} />{t('studio_tests.fc_unique', 'Unique')}</label>
            {/* Why "Show the steps" cannot be pressed yet. */}
            {w.empty ? <p className="text-xs text-[var(--text-tertiary)]" role="status">{t('studio_tests.fc_nothing_yet', 'The field is like this already: pick another type or another rule to see the steps.')}</p> : null}
        </div>
    );
}

function PlacesList({ proposal }: { proposal: FieldChangeProposal }) {
    const { t } = useTranslation();
    const places = proposal.places || [];
    if (!places.length) return null;
    return (
        <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
                {t('studio_tests.fc_places_title', 'Where the app reads {field}', { field: `“${proposal.fieldName || proposal.field}”` })}
            </p>
            <ul className="flex list-disc flex-col gap-0.5 pl-5" data-testid="field-change-places">
                {places.map((p) => <li key={`${p.kind}:${p.id}`}>{placeText(t, p)}</li>)}
            </ul>
        </div>
    );
}

function ProposalView({ proposal, inPlace, dirty }: { proposal: FieldChangeProposal; inPlace: boolean; dirty: boolean }) {
    const { t } = useTranslation();
    const c = proposal.counts;
    if (inPlace) return <InPlaceNotice />;
    const counts = t('studio_tests.fc_counts', '{rows} rows, {values} with a value, {wontFit} that do not fit the new type, {places} places in the app', {
        rows: c.rows, values: c.values, wontFit: c.wontFit, places: c.places,
    });
    return (
        <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)]" data-testid="field-change-proposal">
            <p className="text-[var(--text-primary)]">{sayMsg(t, proposal.summary, counts)}</p>
            {dirty ? <p className="text-[var(--text-primary)]" role="status">{t('studio_tests.fc_save_first', 'Save your changes first: starting the change loads the data model again, and unsaved changes would be lost.')}</p> : null}
            {proposal.busy ? <p>{t('studio_tests.fc_busy', 'The table is busy with a job or a sync. Start the change once it has finished.')}</p> : null}
            <ol className="flex list-decimal flex-col gap-1 pl-5">
                {proposal.steps.map((s) => <li key={s.key}>{sayMsg(t, s.msg, s.text)}</li>)}
            </ol>
            <PlacesList proposal={proposal} />
        </div>
    );
}

function useWizard(props: SafeFieldChangeWizardProps) {
    const { appId, table } = props;
    const first = (table.fields || []).find((f) => f.id === props.fieldId) || (table.fields || []).find((f) => f.id);
    const [fieldId, setFieldId] = useState(first?.id || '');
    const field = (table.fields || []).find((f) => f.id === fieldId);
    const [type, setType] = useState(props.toType && (FILLABLE_TYPES as readonly string[]).includes(props.toType) ? props.toType : field?.type || 'text');
    const [required, setRequired] = useState(!!field?.required);
    const [unique, setUnique] = useState(!!field?.unique);
    const [step, setStep] = useState<Step>(1);
    const [proposal, setProposal] = useState<FieldChangeProposal | null>(null);
    const [busy, setBusy] = useState(false);
    const [inPlace, setInPlace] = useState(false);
    const change = changeOf(field, type, required, unique);
    const pickField = (id: string) => {
        const f = (table.fields || []).find((x) => x.id === id);
        setFieldId(id); setType(f?.type || 'text'); setRequired(!!f?.required); setUnique(!!f?.unique);
    };
    const { t } = useTranslation();
    const run = async (fn: () => Promise<void>, failed: string) => {
        setBusy(true);
        try { await fn(); } catch (err) { toast.error(refusalText(t, err, failed)); } finally { setBusy(false); }
    };
    return {
        table, fieldId, pickField, type, setType, required, setRequired, unique, setUnique, step, setStep, proposal, busy, inPlace, setInPlace, change,
        empty: Object.keys(change).length === 0,
        // The preview names the new field as the start will ("Amount (nieuw)" in Dutch), not by the server's English default.
        preview: (failed: string) => run(async () => {
            setProposal((await fieldChangeApi.preview(appId, table.id, fieldId, startedChange(t, field, change))).proposal);
            setStep(2);
        }, failed),
        // The panel closes on the table it was opened from; the change shows there with its state.
        start: (failed: string) => run(async () => {
            const sent = startedChange(t, field, change);
            await fieldChangeApi.start(appId, table.id, fieldId, sent);
            toast.success(t('studio_tests.fc_started_named', 'The change of {field} has started: a job fills {newField}. You see how far it is under the table.', {
                field: `“${nameOfField(field)}”`, newField: `“${sent.name}”`,
            }));
            props.onStarted();
            props.onClose();
        }, failed),
    };
}

type Wizard = ReturnType<typeof useWizard>;

function WizardFooter({ w, props }: { w: Wizard; props: SafeFieldChangeWizardProps }) {
    const { t } = useTranslation();
    const failed = t('studio_tests.fc_failed', 'The field change could not be done.');
    const canInPlace = props.policy !== 'block' && !!props.onInPlace;
    if (w.step === 1) {
        return (
            <>
                <Button variant="ghost" size="sm" onClick={props.onClose}>{t('common.cancel', 'Cancel')}</Button>
                <Button variant="primary" size="sm" disabled={w.empty || w.busy} busy={w.busy} onClick={() => void w.preview(failed)}>{t('studio_tests.fc_preview', 'Show the steps')}</Button>
            </>
        );
    }
    return (
        <>
            <Button variant="ghost" size="sm" onClick={() => { w.setStep(1); w.setInPlace(false); }}>{t('studio_derive.back', 'Back')}</Button>
            {canInPlace && !w.inPlace ? <Button variant="ghost" size="sm" onClick={() => w.setInPlace(true)}>{t('studio_tests.fc_in_place', 'Change it in place instead')}</Button> : null}
            {w.inPlace ? (
                <Button variant="primary" size="sm" onClick={() => { props.onInPlace?.(w.table.id, w.fieldId, w.change); props.onClose(); }}>{t('studio_tests.fc_in_place_apply', 'Change in place')}</Button>
            ) : (
                <Button variant="primary" size="sm" disabled={w.busy || !!props.dirty || !!w.proposal?.busy || !!w.proposal?.open} busy={w.busy}
                    onClick={() => void w.start(failed)}>
                    {t('studio_tests.fc_start', 'Start the change')}
                </Button>
            )}
        </>
    );
}

export default function SafeFieldChangeWizard(props: SafeFieldChangeWizardProps) {
    const { t } = useTranslation();
    const w = useWizard(props);
    return (
        <Modal open onClose={props.onClose} placement="right" size="lg"
            title={t('studio_tests.fc_title', 'Change a field safely')}
            footer={<WizardFooter w={w} props={props} />}>
            <div className="flex flex-col gap-3">
                {/* The change ends in a publication, which a code build for the old data model stops: said here, with its button. */}
                <PanelCodeRebuildCue appId={props.appId} />
                {w.step === 1 || !w.proposal ? <ChangeForm w={w} /> : <ProposalView proposal={w.proposal} inPlace={w.inPlace} dirty={!!props.dirty} />}
            </div>
        </Modal>
    );
}
