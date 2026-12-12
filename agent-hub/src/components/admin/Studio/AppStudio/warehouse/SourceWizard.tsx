/**
 * "Add a source": a panel on the right in four steps, without the AI. Each step has a title and a
 * sentence that says what happens on Next; Next stays off with the reason under it until the step
 * is complete, and a refused call says in plain words what went wrong, with the server's own text
 * under Details. (1) the kind and where the rows come from (SourceWizardKind.tsx); (2) a preview of
 * the first page, the key and what each load does; (3) the raw table: types, formats, personal
 * columns, deletes and a schedule; (4) a review with the counts of a trial run, nothing written
 * (SourceWizardSteps.tsx). "Add source" stores it as a draft, and stays off while no row of the
 * test load would load. Cancel, the close button, Escape and a click outside all ask first when
 * closing would lose what was typed.
 */
import { useState } from 'react';
import { X } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi } from '@/api/studioWarehouse';
import RefusalNote from './RefusalNote';
import { refusalOf } from './sourcesModel';
import { MAX_PERSONAL, SCHEDULE_MINUTES } from './sourceWizardModel';
import type { Problem, SourceKind } from './sourceWizardModel';
import KindStep from './SourceWizardKind';
import { PreviewStep, ReviewStep, TableStep } from './SourceWizardSteps';
import { useSourceWizard } from './useSourceWizard';

type T = ReturnType<typeof useTranslation>['t'];

export interface SourceWizardProps {
    appId: string;
    onClose: () => void;
    onSaved: (sourceId: string) => void;
    api?: WarehouseApi;
    /** The kind the wizard opens on (a start that named it); else a web address. */
    initialKind?: SourceKind;
}

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const PROBLEMS_ID = 'source-wizard-problems';

/** The title of each step and the sentence that says what happens there. */
function stepWords(t: T): Array<[string, string]> {
    return [
        [t('studio_warehouse.wizard.step1', 'Where the rows come from'), t('studio_warehouse.wizard.step1_note', 'Choose where the rows come from. Next reads the first page, so you can check it before anything is saved.')],
        [t('studio_warehouse.wizard.step2', 'Preview and identifying columns'), t('studio_warehouse.wizard.step2_note', 'This is the first page of the source. Tick the columns that identify a row, and choose how the source loads.')],
        [t('studio_warehouse.wizard.step3', 'Where the rows go'), t('studio_warehouse.wizard.step3_note', 'Choose which columns to keep and how often the source loads. Next does a test load; nothing is saved yet.')],
        [t('studio_warehouse.wizard.step4', 'Check and add'), t('studio_warehouse.wizard.step4_note', 'This is what a test load found. Add source saves it as a draft; it loads only after you confirm it.')],
    ];
}

/** A source that is sent rows has no first page and no test load: what steps 2 to 4 say instead. */
function pushNote(step: number, t: T, otherwise: string): string {
    if (step === 2) return t('studio_warehouse.push.step2_note', 'This is your example row. Tick the columns that identify a row, and choose the column that says which copy of a row is newer.');
    if (step === 3) return t('studio_warehouse.push.step3_note', 'Choose which columns to keep and how far behind the table may be. Nothing is saved yet.');
    return step === 4 ? t('studio_warehouse.push.step4_note', 'Add source saves it as a draft; it loads only after you confirm it.') : otherwise;
}

export default function SourceWizard({ appId, onClose, onSaved, api = warehouseApi, initialKind }: SourceWizardProps) {
    const { t } = useTranslation();
    const w = useSourceWizard(api, appId, onSaved, (e) => refusalOf(e, t), initialKind);
    const [asking, setAsking] = useState(false);
    const [title, stepNote] = stepWords(t)[w.step - 1];
    const note = w.state.kind === 'push' ? pushNote(w.step, t, stepNote) : stepNote;
    const blocked = w.problems.length > 0;
    const close = () => { if (w.dirty) setAsking(true); else onClose(); };
    const footer = (
        <div className="flex items-center justify-between gap-2">
            <span className={MUTED}>{t('studio_warehouse.wizard.step_of', 'Step {n} of 4', { n: w.step })}</span>
            <span className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={w.busy} onClick={close}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
                {w.step > 1 ? <Button size="sm" variant="ghost" disabled={w.busy} onClick={w.back}>{t('studio_warehouse.wizard.back', 'Back')}</Button> : null}
                <Button size="sm" variant="primary" busy={w.busy} disabled={blocked} aria-describedby={blocked ? PROBLEMS_ID : undefined} onClick={() => { void w.next(); }}>
                    {w.step === 4 ? t('studio_warehouse.wizard.save', 'Add source') : t('studio_warehouse.wizard.next', 'Next')}
                </Button>
            </span>
        </div>
    );
    return (
        <Modal open onClose={close} placement="right" size="lg" title={`${t('studio_warehouse.wizard.title', 'Add a source')} · ${title}`} footer={footer}
            headerActions={<IconButton icon={X} size="sm" label={t('studio_warehouse.wizard.close', 'Close')} onClick={close} />}>
            <div className="flex flex-col gap-3" data-testid="source-wizard">
                <p className="text-xs text-[var(--text-secondary)]">{note}</p>
                {w.step === 1 ? <KindStep api={api} appId={appId} state={w.state} set={w.setState} busy={w.busy} t={t}
                    onFile={(f) => w.upload(f, {
                        unsupported: t('studio_warehouse.wizard.file_unsupported', 'This kind of file cannot be a source: use CSV, Excel (.xlsx or .xls), OpenDocument (.ods) or JSON.'),
                        empty: t('studio_warehouse.wizard.file_empty', 'This file is empty: there is nothing in it to load.'),
                    },
                        (e) => t('studio_warehouse.wizard.upload_failed', 'The file could not be uploaded: {message}', { message: (e as { message?: string } | null)?.message || '' }))} /> : null}
                {w.step === 2 && w.inspection ? <PreviewStep inspection={w.inspection} state={w.state} set={w.setState} t={t} /> : null}
                {w.step === 3 ? <TableStep state={w.state} set={w.setState} t={t} /> : null}
                {w.step === 4 && (w.trial || w.state.kind === 'push') ? <ReviewStep trial={w.trial} t={t} /> : null}
                {blocked ? (
                    <div id={PROBLEMS_ID} className="flex flex-col gap-1" role="status">
                        {w.problems.map((p) => <p key={p} className={MUTED}>{problemText(p, t)}</p>)}
                    </div>
                ) : null}
                {w.error ? <RefusalNote refusal={w.error} /> : null}
            </div>
            <ConfirmDialog open={asking} destructive onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onClose(); }}
                title={t('studio_warehouse.wizard.close_title', 'Stop adding this source?')}
                description={t('studio_warehouse.wizard.close_note', 'What you filled in is lost. Nothing was saved.')}
                confirmLabel={t('studio_warehouse.wizard.close_confirm', 'Stop')} cancelLabel={t('studio_warehouse.wizard.close_keep', 'Keep going')} />
        </Modal>
    );
}

function problemText(p: Problem, t: T): string {
    const texts: Record<Problem, string> = {
        url: t('studio_warehouse.wizard.need_url', 'Give the address of the rows, starting with https://.'),
        integration: t('studio_warehouse.wizard.need_integration_choice', 'Choose the integration and the action that lists the rows.'),
        file: t('studio_warehouse.wizard.need_file', 'Upload the file first.'),
        database: t('studio_warehouse.wizard.need_database', 'Choose the database, the table or view, and at least one column to read.'),
        push_sample: t('studio_warehouse.wizard.need_push_sample', 'Paste one example row as JSON: an object with the columns the other system sends.'),
        version: t('studio_warehouse.wizard.need_version', 'Choose the column that says which copy of a row is newer, and keep it.'),
        freshness: t('studio_warehouse.wizard.need_freshness', 'The goal is a whole number of minutes, or empty for no goal.'),
        table_key: t('studio_warehouse.wizard.need_table_key', 'The technical name uses lower case letters, digits and underscores, and starts with a letter.'),
        fields: t('studio_warehouse.wizard.need_fields', 'Keep at least one column.'),
        key: t('studio_warehouse.wizard.need_key', 'Tick the column or columns that identify a row.'),
        cursor: t('studio_warehouse.wizard.need_cursor', 'To load only what changed, choose a change column: a column whose value goes up with every change.'),
        paging: t('studio_warehouse.wizard.need_paging_param', 'Give the name of the part of the address that holds the page: letters, digits and underscores.'),
        schedule: t('studio_warehouse.wizard.need_schedule', 'How often is a whole number of minutes from {min} to {max}, or empty to load only when you choose.', { min: SCHEDULE_MINUTES.min, max: SCHEDULE_MINUTES.max }),
        format: t('studio_warehouse.wizard.need_format', 'Some columns can be read in more than one way: choose how they write a date or which decimal sign they use.'),
        personal_many: t('studio_warehouse.wizard.need_fewer_personal_wizard', 'At most {n} columns can hold personal data. Unmark columns, or leave out the columns you do not need.', { n: MAX_PERSONAL }),
        nothing_loads: t('studio_warehouse.wizard.need_rows', 'None of the rows would load. Go back and change the type of the columns, or how they write dates and numbers.'),
    };
    return texts[p];
}
