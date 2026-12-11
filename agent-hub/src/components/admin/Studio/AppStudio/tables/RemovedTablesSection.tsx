import { useQuery, useQueryClient } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useState } from 'react';

import toast from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { TextField } from '@/ui/fields';
import { messageOf } from '@/utils/caughtError';

import { fieldChangeApi } from './fieldChangeApi';
import type { RemovedEraseResult, RestorePoint } from './fieldChangeApi';
import { goLiveRefusalOf, refusalText, untilText } from './fieldChangeText';
import { GoLiveSaveDialog } from './MigrationPreviewDialog';
import type { GoLiveSaveRefusal } from './MigrationPreviewDialog';
import type { GoLiveAnswers } from '../tests/goLiveApi';
import { useMayDo } from '../collab/buildRights';
import { askAboutSave } from './askSecondPerson';

/**
 * Under the table list: the tables removed from the data model that a restore point still holds.
 * Each can be put back with its rows ("Restore removed table"), and a person can be erased from
 * what a removed table left behind (server: appStudio/goLive/restoreErase.mts): a raw table by a
 * value of its subject fields or, without those, by source key; an app table by a value of a field
 * the person picks. Both ask first and say what happens; the erase cannot be undone.
 */

export interface RemovedTablesSectionProps {
    appId: string;
    /** The draft holds unsaved changes: a restore saves the model on the server, so it waits for them. */
    dirty: boolean;
    /** The model changed on the server: load it again. */
    onModelChanged: () => void;
    /**
     * The ids of the tables the saved data model holds. A save that removes a table changes them,
     * and the list is read again at once: the table removed just now shows here.
     */
    savedTableIds?: readonly string[];
}

const pointsKey = (appId: string) => ['studioRestorePoints', appId] as const;
const removedKey = (appId: string, saved: readonly string[] = []) => [...pointsKey(appId), 'removedTables', [...saved].sort().join(',')] as const;

const BOX = 'mt-4 rounded-lg border p-3 border-[var(--border-default)] bg-[var(--bg-secondary)]';
const HEAD = 'mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]';


type EraseKind = 'subject' | 'keys' | 'fields';

/** The erase body from what was typed: the value (with the picked field of an app table), or one source key per line. */
function eraseBody(erase: EraseKind, text: string, field: string): { subject: string; fields?: string[] } | { keys: string[] } | null {
    if (erase === 'fields') return text.trim() && field ? { subject: text.trim(), fields: [field] } : null;
    if (erase === 'subject') return text.trim() ? { subject: text.trim() } : null;
    const keys = [...new Set(text.split('\n').map((k) => k.trim()).filter(Boolean))];
    return keys.length ? { keys } : null;
}

function erasedMessage(t: TranslateFn, out: RemovedEraseResult): string {
    if (!out.keys && !out.rows) return t('studio_golive.removed_erase_none', 'No row in the restore point matched. Nothing was erased.');
    return t('studio_golive.removed_erase_done', 'Erased: {rows} kept rows and {rejects} refused rows.', { rows: out.rows, rejects: out.rejects });
}

/** A removed app table: the field the person is found by. */
function PersonFieldPick({ point, field, onField }: { point: RestorePoint; field: string; onField: (key: string) => void }) {
    const { t } = useTranslation();
    const label = t('studio_golive.removed_erase_field', 'Field that holds the value');
    return (
        <label className="mb-3 flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
            {label}
            <select aria-label={label} value={field} onChange={(e) => onField(e.target.value)}
                className="rounded-md border px-2 py-1.5 text-sm border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)]">
                {(point.personFields || []).map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
            </select>
        </label>
    );
}

function EraseScreen({ appId, point, onClose }: { appId: string; point: RestorePoint & { erase: EraseKind }; onClose: () => void }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const client = useQueryClient();
    const [text, setText] = useState('');
    const [field, setField] = useState(point.personFields?.[0]?.key ?? '');
    const [busy, setBusy] = useState(false);
    const body = eraseBody(point.erase, text, field);
    const table = point.tableName;
    const submit = async () => {
        if (!body) return;
        const ok = await confirm({
            title: t('studio_golive.removed_erase_confirm_title', 'Erase this person for good?'),
            description: t('studio_golive.removed_erase_confirm_body', 'Their rows leave the restore point of {table}, and they are kept out: putting the table back or loading it again does not bring them back. This cannot be undone.', { table }),
            confirmLabel: t('studio_golive.removed_erase_confirm', 'Erase for good'),
            cancelLabel: t('studio_tests.cancel', 'Cancel'),
            destructive: true,
        });
        if (!ok) return;
        setBusy(true);
        try {
            toast.success(erasedMessage(t, await fieldChangeApi.eraseFromRemoved(appId, point.tableId, body)));
            await client.invalidateQueries({ queryKey: pointsKey(appId) });
            onClose();
        } catch (err) {
            toast.error(messageOf(err, t('studio_golive.removed_erase_failed', 'The person could not be erased.')));
        } finally {
            setBusy(false);
        }
    };
    const bySubject = point.erase !== 'keys';
    const label = bySubject ? t('studio_golive.removed_erase_subject', 'Value that identifies the person') : t('studio_golive.removed_erase_keys', 'Source keys, one per line');
    return (
        <Drawer open onClose={onClose} title={t('studio_golive.removed_erase_title', 'Erase a person from {table}', { table })}
            footer={(
                <>
                    <Button variant="ghost" onClick={onClose}>{t('studio_tests.cancel', 'Cancel')}</Button>
                    <Button variant="danger" disabled={!body || busy} busy={busy} onClick={() => void submit()}>{t('studio_golive.removed_erase_next', 'Erase')}</Button>
                </>
            )}>
            <p className="mb-3 text-sm text-[var(--text-secondary)]">
                {point.erase === 'fields'
                    ? t('studio_golive.removed_erase_intro_fields', 'Pick the field that held the person\'s details and fill in the value, such as their e-mail address. Every row of {table} with that value in that field leaves the restore point.', { table })
                    : bySubject
                    ? t('studio_golive.removed_erase_intro_subject', 'Fill in a value the person\'s details held, such as their e-mail address. Every row of {table} with that value leaves the restore point.', { table })
                    : t('studio_golive.removed_erase_intro_keys', '{table} names no fields that identify a person, so their rows are found by their source keys.', { table })}
            </p>
            {point.erase === 'fields' ? <PersonFieldPick point={point} field={field} onField={setField} /> : null}
            <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                {label}
                {bySubject
                    ? <TextField aria-label={label} value={text} onChange={(e) => setText(e.target.value)} />
                    : <textarea aria-label={label} rows={5} value={text} onChange={(e) => setText(e.target.value)}
                        className="rounded-md border px-2 py-1.5 text-sm border-[var(--border-default)] bg-[var(--bg-primary)] text-[var(--text-primary)]" />}
            </label>
            {confirmDialog}
        </Drawer>
    );
}

/**
 * Putting a removed table back: a confirmation first, then the restore. In a live app the restore
 * is a data model save the check judges like any other (the table's roles get their rights back):
 * the same dialog a save opens asks the acknowledgements, and the restore goes again with them.
 */
function useRestoreTable(props: RemovedTablesSectionProps) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const { confirm, confirmDialog } = useConfirm();
    const [busy, setBusy] = useState(false);
    const [asking, setAsking] = useState<{ point: RestorePoint; refusal: GoLiveSaveRefusal } | null>(null);
    const send = async (point: RestorePoint, answers?: GoLiveAnswers) => {
        const table = point.tableName;
        setBusy(true);
        try {
            const out = answers
                ? await fieldChangeApi.restoreTable(props.appId, point.tableId, answers)
                : await fieldChangeApi.restoreTable(props.appId, point.tableId);
            setAsking(null);
            toast.success(t('studio_golive.removed_table_restored', '{table} is back with {rows} rows.', { table, rows: out.restored }));
            props.onModelChanged();
            await client.invalidateQueries({ queryKey: pointsKey(props.appId) });
        } catch (err) {
            const refusal = goLiveRefusalOf(err);
            if (refusal) setAsking({ point, refusal });
            else toast.error(refusalText(t, err, t('studio_golive.removed_table_failed', 'The table could not be put back.')));
        } finally {
            setBusy(false);
        }
    };
    const restore = async (point: RestorePoint) => {
        if (props.dirty) { toast.error(t('studio_tests.removed_unsaved', 'Save your changes first.')); return; }
        const table = point.tableName;
        const ok = await confirm({
            title: t('studio_golive.removed_table_confirm_title', 'Put {table} back?', { table }),
            description: t('studio_golive.removed_table_confirm_body', '{table} comes back in the data model with its fields and the {rows} rows its restore point kept. The restore point is used up by this.', { table, rows: point.rows }),
            confirmLabel: t('studio_golive.removed_table_confirm', 'Put it back'),
            cancelLabel: t('studio_tests.cancel', 'Cancel'),
        });
        if (ok) await send(point);
    };
    const askDialog = (
        <GoLiveSaveDialog key={asking ? `${asking.point.id}:${asking.refusal.code}` : 'none'} refusal={asking?.refusal ?? null} saving={busy}
            labels={{ back: t('studio_golive.restore_back', 'Do not restore'), save: t('studio_golive.removed_table_confirm', 'Put it back') }}
            onCancel={() => setAsking(null)} onSave={(answers) => { if (asking) void send(asking.point, answers); }}
            onAskSecondPerson={(keys) => { if (asking) void askAboutSave(props.appId, keys, asking.refusal.model, t); }} />
    );
    return { busy, restore, confirmDialog, askDialog };
}

export default function RemovedTablesSection(props: RemovedTablesSectionProps) {
    const { t, resolvedLocale } = useTranslation();
    const points = useQuery({ queryKey: removedKey(props.appId, props.savedTableIds), queryFn: () => fieldChangeApi.restorePoints(props.appId) });
    const { busy, restore, confirmDialog, askDialog } = useRestoreTable(props);
    // Restoring and erasing are the owner's (the server refuses anyone else): not offered to others.
    const manages = useMayDo('data_manage');
    const [erasing, setErasing] = useState<(RestorePoint & { erase: EraseKind }) | null>(null);
    const removed = (points.data?.restorePoints || []).filter((p) => p.kind === 'table');
    if (!removed.length) return null;
    return (
        <div className={BOX} data-testid="removed-tables-section">
            <div className={HEAD}>
                <History className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                {t('studio_golive.removed_tables_title', 'Removed tables')}
            </div>
            <ul>
                {removed.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 py-1 text-xs" data-testid="removed-table-row">
                        <span className="text-[var(--text-primary)]">{t('studio_golive.removed_table_until', '{table}: {rows} rows kept until {date}', { table: p.tableName, rows: p.rows, date: untilText(p.expiresAt, resolvedLocale) })}</span>
                        {manages ? <Button size="sm" disabled={busy} onClick={() => void restore(p)}>{t('studio_golive.removed_table_restore', 'Restore removed table')}</Button> : null}
                        {manages && p.erase ? (
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setErasing({ ...p, erase: p.erase as EraseKind })}>
                                {t('studio_golive.removed_erase_open', 'Erase a person')}
                            </Button>
                        ) : null}
                    </li>
                ))}
            </ul>
            {erasing ? <EraseScreen appId={props.appId} point={erasing} onClose={() => setErasing(null)} /> : null}
            {confirmDialog}
            {askDialog}
        </div>
    );
}
