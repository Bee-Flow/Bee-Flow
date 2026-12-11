import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, History } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';

import { fieldChangeApi, fieldChangesKey, isOpenChange as isOpen } from './fieldChangeApi';
import type { FieldChangeRow, RestorePoint } from './fieldChangeApi';
import type { FieldChangePlace } from './fieldChangeApi';
import { changeStateText, goLiveRefusalOf, placeText, refusalText, switchedText } from './fieldChangeText';
import { GoLiveSaveDialog } from './MigrationPreviewDialog';
import type { GoLiveSaveRefusal } from './MigrationPreviewDialog';
import { pointLineText, restoredText } from './restorePointText';
import type { ModelTable } from './tablesManagerModel';
import { PanelCodeRebuildCue } from '../code/CodeRebuildCue';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import { askAboutSave } from './askSecondPerson';
import type { GoLiveAnswers } from '../tests/goLiveApi';

/**
 * Under a saved table's fields: the field changes on their way, each with ONE line that says where
 * it stands (the job that fills the new field, or what the finish waits for and until when) and its
 * next step (switch the draft once the new field is filled, finish when nothing is left to wait
 * for, or stop); the button that opens the safe change of a field; and the fields removed from this
 * table, and apart from them the values a type change cleared, that a restore point still holds,
 * until it expires. A code component or a test the switch could not move is the owner's to change:
 * "I changed this" lets the finish go on for it. While a change is open the list is read again
 * every half minute, so the line stays true. The steps are the owner's (`data_manage`): a builder reads
 * where each change stands, and one line says who takes the steps.
 */

export interface FieldChangesSectionProps {
    appId: string;
    table: ModelTable;
    /** The draft holds unsaved changes: a step that saves the model on the server waits for them. */
    dirty: boolean;
    onChangeSafely: () => void;
    /** The model changed on the server (a step, a restore): load it again. */
    onModelChanged: () => void;
}

const POLL_MS = 30_000;

/**
 * The restore points of a table. Its saved fields are part of the key: a save that removes a field,
 * or a type change that clears values, changes them, and the list is read again at once.
 */
const pointsKey = (appId: string, table: ModelTable) => [
    'studioRestorePoints', appId, table.id, (table.fields || []).map((f) => `${f.id}:${f.type || ''}`).join(','),
] as const;

const BOX = 'rounded-lg border p-3 border-[var(--border-default)] bg-[var(--bg-secondary)]';
const HEAD = 'mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]';

function nameOf(table: ModelTable, fieldId: string): string {
    const f = (table.fields || []).find((x) => x.id === fieldId);
    return f?.name || f?.key || fieldId;
}

type StepKind = 'switch' | 'finish' | 'cancel';

/** A place the owner changes by hand and says so: a code component or a test (the server checks the rest). */
const ownChange = (p: FieldChangePlace): boolean => p.kind === 'code' || p.kind === 'test';
const placeKey = (p: FieldChangePlace): string => `${p.kind}:${p.id}`;

/** The finish waits for nothing, or only for places the owner says they changed. */
function mayFinish(row: FieldChangeRow, handled: ReadonlySet<string>): boolean {
    const waits = row.status?.waits;
    if (!waits) return true;
    const places = waits.places || [];
    return waits.kind === 'places' && places.length > 0 && places.every((p) => ownChange(p) && handled.has(placeKey(p)));
}

function NextStep({ row, busy, onStep, reason, handled }: { row: FieldChangeRow; busy: boolean; onStep: (kind: StepKind) => void; reason: string; handled: ReadonlySet<string> }) {
    const { t } = useTranslation();
    if (row.step === 'filling') {
        // The switch waits for a filled field; without a status (an older server) it stays offered.
        const filled = !row.status?.fill || row.status.fill === 'filled';
        return (
            <>
                <Button size="sm" disabled={busy || !filled} title={filled ? undefined : reason} onClick={() => onStep('switch')}>{t('studio_tests.fc_switch', 'Switch the draft')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => onStep('cancel')}>{t('studio_tests.fc_cancel', 'Stop')}</Button>
            </>
        );
    }
    const waiting = !mayFinish(row, handled);
    return <Button size="sm" disabled={busy || waiting} title={waiting ? reason : undefined} onClick={() => onStep('finish')}>{t('studio_tests.fc_finish', 'Finish')}</Button>;
}

function LeftPlace({ place, handled, onHandled }: { place: FieldChangePlace; handled: boolean; onHandled: ((on: boolean) => void) | null }) {
    const { t } = useTranslation();
    return (
        <li>
            {placeText(t, place)}
            {onHandled && ownChange(place) ? (
                <label className="ml-2 inline-flex items-center gap-1 text-[var(--text-primary)]">
                    <input type="checkbox" checked={handled} onChange={(e) => onHandled(e.target.checked)} />
                    {t('studio_tests.fc_handled', 'I changed this')}
                </label>
            ) : null}
        </li>
    );
}

interface ChangeRowViewProps {
    row: FieldChangeRow; table: ModelTable; busy: boolean;
    /** The places of this change the owner says they changed (`kind:id`). */
    handled: ReadonlySet<string>;
    onHandled: (place: string, on: boolean) => void;
    /** Null for someone who reads the change but does not take its steps. */
    onStep: ((kind: StepKind) => void) | null;
}

function ChangeRowView({ row, table, busy, handled, onHandled, onStep }: ChangeRowViewProps) {
    const { t, resolvedLocale } = useTranslation();
    const state = changeStateText(t, row, (id) => nameOf(table, id), resolvedLocale);
    const left = row.status?.waits?.places || [];
    const moved = row.status?.moved || [];
    return (
        <li className="flex flex-col gap-1 py-1 text-xs" data-testid="field-change-row">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-[var(--text-primary)]">{`${nameOf(table, row.fromFieldId)} → ${nameOf(table, row.toFieldId)}`}</span>
                {onStep ? <NextStep row={row} busy={busy} onStep={onStep} reason={state} handled={handled} /> : null}
            </div>
            <span className="text-[var(--text-secondary)]" role="status" data-testid="field-change-state">{state}</span>
            {left.length ? (
                <ul className="list-disc pl-5 text-[var(--text-secondary)]">
                    {left.map((p) => <LeftPlace key={placeKey(p)} place={p} handled={handled.has(placeKey(p))} onHandled={onStep ? (on) => onHandled(placeKey(p), on) : null} />)}
                </ul>
            ) : null}
            {moved.length ? (
                <span className="text-[var(--text-tertiary)]">
                    {t('studio_tests.fc_moved_list', 'Reads the new field now: {places}.', { places: moved.map((p) => placeText(t, { ...p, why: undefined })).join(', ') })}
                </span>
            ) : null}
        </li>
    );
}

function RemovedFieldRow({ point, field, busy, onRestore }: { point: RestorePoint; field: RestorePoint['fields'][number]; busy: boolean; onRestore: (() => void) | null }) {
    const { t, resolvedLocale } = useTranslation();
    const text = pointLineText(t, point, field, resolvedLocale);
    return (
        <li className="flex flex-wrap items-center gap-2 py-1 text-xs" data-testid="removed-field-row">
            <span className="text-[var(--text-primary)]">{text}</span>
            {onRestore ? (
                <Button size="sm" disabled={busy} onClick={onRestore}>
                    {field.clearedTo ? t('studio_tests.removed_put_back', 'Put the values back') : t('studio_tests.removed_restore', 'Restore removed field')}
                </Button>
            ) : null}
        </li>
    );
}

type PointField = RestorePoint['fields'][number];

/**
 * The steps of a change and the restores of removed values. A restore in a live app is a data model
 * save the check judges like any other: when it asks acknowledgements, the save dialog asks them
 * and the restore goes again with the answers.
 */
function useSteps(props: FieldChangesSectionProps) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<{ point: RestorePoint; field: PointField; refusal: GoLiveSaveRefusal } | null>(null);
    // Per change: the code components and tests the owner says they changed.
    const [handled, setHandled] = useState<Record<string, ReadonlySet<string>>>({});
    const handledOf = (id: string): ReadonlySet<string> => handled[id] || new Set<string>();
    const markHandled = (id: string, place: string, on: boolean) => setHandled((cur) => {
        const next = new Set(cur[id] || []);
        if (on) next.add(place); else next.delete(place);
        return { ...cur, [id]: next };
    });
    /** `fn` answers what to say, or null when it asks the person something first (nothing changed yet). */
    const run = async (fn: () => Promise<string | null>) => {
        if (props.dirty) { toast.error(t('studio_tests.removed_unsaved', 'Save your changes first.')); return; }
        setBusy(true);
        try {
            const said = await fn();
            if (said === null) return;
            toast.success(said);
            props.onModelChanged();
            await client.invalidateQueries({ queryKey: fieldChangesKey(props.appId) });
            await client.invalidateQueries({ queryKey: ['studioRestorePoints', props.appId] });
        } catch (err) {
            toast.error(refusalText(t, err, t('studio_tests.fc_failed', 'The field change could not be done.')));
        } finally {
            setBusy(false);
        }
    };
    const step = (row: FieldChangeRow, kind: StepKind) => run(async () => {
        const from = `“${nameOf(props.table, row.fromFieldId)}”`;
        if (kind === 'switch') {
            const out = await fieldChangeApi.switchTo(props.appId, row.id);
            return switchedText(t, out.moved || [], out.unmoved || []);
        }
        if (kind === 'finish') {
            await fieldChangeApi.finish(props.appId, row.id, [...handledOf(row.id)]);
            return t('studio_tests.fc_finished', 'The change is finished: {field} is gone, and its values are kept in a restore point.', { field: from });
        }
        await fieldChangeApi.cancel(props.appId, row.id);
        return t('studio_tests.fc_stopped', 'The change of {field} is stopped: the new field is gone again.', { field: from });
    });
    const restore = (point: RestorePoint, field: PointField, answers?: GoLiveAnswers) => run(async () => {
        try {
            const out = answers
                ? await fieldChangeApi.restoreField(props.appId, point.tableId, field.id, point.id, answers)
                : await fieldChangeApi.restoreField(props.appId, point.tableId, field.id, point.id);
            setAsking(null);
            return restoredText(t, field, out.restored);
        } catch (err) {
            const refusal = goLiveRefusalOf(err);
            if (!refusal) throw err;
            setAsking({ point, field, refusal });
            return null;
        }
    });
    const askDialog = (
        <GoLiveSaveDialog key={asking ? `${asking.point.id}.${asking.field.id}:${asking.refusal.code}` : 'none'} refusal={asking?.refusal ?? null} saving={busy}
            labels={{
                back: t('studio_golive.restore_back', 'Do not restore'),
                save: asking?.field.clearedTo ? t('studio_tests.removed_put_back', 'Put the values back') : t('studio_tests.removed_restore', 'Restore removed field'),
            }}
            onCancel={() => setAsking(null)} onSave={(answers) => { if (asking) void restore(asking.point, asking.field, answers); }}
            onAskSecondPerson={(keys) => { if (asking) void askAboutSave(props.appId, keys, asking.refusal.model, t); }} />
    );
    return { busy, step, restore, handledOf, markHandled, askDialog };
}

/** One heading with its restore point lines; nothing when there are none. */
function PointList({ title, rows }: { title: string; rows: ReactNode[] }) {
    if (!rows.length) return null;
    return (
        <>
            <div className={`${HEAD} mt-3`}>
                <History className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                {title}
            </div>
            <ul>{rows}</ul>
        </>
    );
}

export default function FieldChangesSection(props: FieldChangesSectionProps) {
    const { t } = useTranslation();
    const { appId, table } = props;
    const changes = useQuery({
        queryKey: fieldChangesKey(appId), queryFn: () => fieldChangeApi.list(appId),
        refetchInterval: (q) => ((q.state.data?.changes || []).some(isOpen) ? POLL_MS : false),
    });
    const points = useQuery({ queryKey: pointsKey(appId, table), queryFn: () => fieldChangeApi.restorePoints(appId, table.id) });
    const { busy, step, restore, handledOf, markHandled, askDialog } = useSteps(props);
    const manages = useMayDo('data_manage');
    const open = (changes.data?.changes || []).filter((c) => c.tableId === table.id && isOpen(c));
    const ofTable = (points.data?.restorePoints || []).filter((p) => p.kind === 'fields' && p.tableId === table.id);
    const rowsOf = (cleared: boolean) => ofTable.flatMap((p) => p.fields.filter((f) => !!f.clearedTo === cleared).map((f) => (
        <RemovedFieldRow key={`${p.id}.${f.id}`} point={p} field={f} busy={busy} onRestore={manages ? () => void restore(p, f) : null} />
    )));
    return (
        <div className={BOX} data-testid="field-changes-section">
            <div className={HEAD}>
                <ArrowRightLeft className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                {t('studio_tests.fc_changes_title', 'Field changes')}
            </div>
            {open.length ? (
                <ul>
                    {open.map((row) => (
                        <ChangeRowView key={row.id} row={row} table={table} busy={busy} handled={handledOf(row.id)}
                            onHandled={(place, on) => markHandled(row.id, place, on)} onStep={manages ? (kind) => void step(row, kind) : null} />
                    ))}
                </ul>
            ) : null}
            {/* A change on its way is published next: a code build for the old data model would stop that. */}
            {open.length ? <PanelCodeRebuildCue appId={appId} /> : null}
            {manages
                ? <Button size="sm" onClick={props.onChangeSafely}>{t('studio_tests.fc_title', 'Change a field safely')}</Button>
                : <OwnerPart text={t('studio_tests.fc_owner_only', 'The owner of the app changes a field safely, takes the steps of such a change and puts removed values back.')} />}
            <PointList title={t('studio_tests.removed_title', 'Removed fields')} rows={rowsOf(false)} />
            <PointList title={t('studio_tests.removed_cleared_title', 'Cleared values')} rows={rowsOf(true)} />
            {askDialog}
        </div>
    );
}
