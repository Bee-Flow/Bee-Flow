/**
 * The menu in a source panel's head: "Remove source" and "Erase a person". Both ask first in a
 * dialog. Removing a source whose table was part of the published app asks why it goes, and the
 * reason goes along with the removal; a source added after the last publication goes without one.
 * When the server still asks for a reason, the dialog stays open with the reason field. A removal
 * the server refuses otherwise (something still reads the raw table) shows its answer, which names
 * what reads it. Erasing takes the person's identifier and deletes the rows whose personal columns
 * hold that value as a whole (an e-mail address whatever its capitals, anything else exactly); it is offered when a column is marked
 * personal, and its button stays off, with the reason under it, while the identifier is empty. When
 * nobody has the value the dialog says so and stays open.
 */
import { useId, useState } from 'react';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { TextField } from '@/ui/fields';
import type { SourceView, WarehouseApi } from '@/api/studioWarehouse';
import { refusalText } from './sourcesModel';
import { codeOf, useWarehouseChange } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];

export interface SourceMenuProps {
    api: WarehouseApi;
    appId: string;
    source: SourceView;
    tableName: string;
    /** The columns marked personal, by their names (in the person's words). */
    subjectNames: readonly string[];
    disabled: boolean;
    onRemoved: () => void;
}

export default function SourceMenu({ api, appId, source, tableName, subjectNames, disabled, onRemoved }: SourceMenuProps) {
    const { t } = useTranslation();
    const [asking, setAsking] = useState<'remove' | 'erase' | null>(null);
    const items = [
        { id: 'erase', label: t('studio_warehouse.panel.menu.erase', 'Erase a person'), disabled: !subjectNames.length,
            title: subjectNames.length ? undefined : t('studio_warehouse.panel.menu.erase_unmarked', 'No column of this table is marked as personal data, so a person cannot be found in it. Mark the columns under Settings.'), onSelect: () => setAsking('erase') },
        { id: 'remove', label: t('studio_warehouse.panel.menu.remove', 'Remove source'), danger: true, onSelect: () => setAsking('remove') },
    ];
    const close = () => setAsking(null);
    return (
        <>
            <Menu items={items} size="sm" disabled={disabled} label={t('studio_warehouse.panel.menu.label', 'More for this source')} />
            {asking === 'remove' ? <RemoveDialog api={api} appId={appId} source={source} tableName={tableName} onClose={close} onRemoved={onRemoved} t={t} /> : null}
            {asking === 'erase' ? <EraseDialog api={api} appId={appId} source={source} tableName={tableName} subjectNames={subjectNames} onClose={close} t={t} /> : null}
        </>
    );
}

interface DialogProps { api: WarehouseApi; appId: string; source: SourceView; tableName: string; onClose: () => void; t: T }

function RemoveDialog({ api, appId, source, tableName, onClose, onRemoved, t }: DialogProps & { onRemoved: () => void }) {
    const reasonId = useId();
    const [askReason, setAskReason] = useState(source.wasLive === true);
    const [reason, setReason] = useState('');
    const remove = useWarehouseChange(appId, (why: string) => api.remove(appId, source.id, why || undefined));
    const needReason = askReason && !reason.trim();
    const doRemove = () => remove.mutate(reason.trim(), {
        onSuccess: () => { onClose(); toast.success(t('studio_warehouse.panel.removed', 'The source and its table are removed.')); onRemoved(); },
        onError: (e) => { if (codeOf(e) === 'reason_required') { setAskReason(true); return; } onClose(); toast.error(refusalText(e, t)); },
    });
    const footer = (
        <>
            <Button variant="secondary" disabled={remove.isPending} onClick={onClose}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
            <Button variant="danger" busy={remove.isPending} disabled={needReason} onClick={doRemove}>{t('studio_warehouse.panel.menu.remove', 'Remove source')}</Button>
        </>
    );
    return (
        <Modal open role="alertdialog" size="sm" onClose={() => { if (!remove.isPending) onClose(); }} footer={footer}
            title={t('studio_warehouse.panel.remove_title', 'Remove the source "{name}"?', { name: source.name })}
            description={t('studio_warehouse.panel.remove_note', 'The source and its table "{table}" with all its rows are removed, and loads that are waiting are cancelled. This cannot be undone. When something else in the app still uses the table, nothing is removed and you see what uses it.', { table: tableName })}>
            {askReason ? (
                <div className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
                    <label htmlFor={reasonId}>{t('studio_warehouse.panel.remove_reason', 'The table "{table}" is part of the published app. Why does it go?', { table: tableName })}</label>
                    <textarea id={reasonId} value={reason} maxLength={500} rows={3} onChange={(e) => setReason(e.target.value)}
                        className="rounded-lg border border-[var(--border-default)] bg-transparent px-2 py-1 text-sm text-[var(--text-primary)]" />
                    {needReason ? <span role="status">{t('studio_warehouse.panel.remove_need_reason', 'Say why the table goes; the reason is kept with the change.')}</span> : null}
                </div>
            ) : null}
        </Modal>
    );
}

function EraseDialog({ api, appId, source, tableName, subjectNames, onClose, t }: DialogProps & { subjectNames: readonly string[] }) {
    const [subject, setSubject] = useState('');
    // The value last looked for that matched nobody: said in the dialog, which stays open to correct it.
    const [notFound, setNotFound] = useState<string | null>(null);
    const erase = useWarehouseChange(appId, (who: string) => api.erase(appId, source.target, who));
    const who = subject.trim();
    const doErase = () => erase.mutate(who, {
        onSuccess: (r) => {
            if (!r.keys) { setNotFound(who); return; }
            onClose();
            toast.success(r.rows === 1
                ? t('studio_warehouse.panel.erased_one', '1 row of that person is deleted.')
                : t('studio_warehouse.panel.erased', '{rows} rows of that person are deleted.', { rows: r.rows }));
        },
        onError: (e) => { onClose(); toast.error(refusalText(e, t)); },
    });
    const footer = (
        <>
            <Button variant="secondary" disabled={erase.isPending} onClick={onClose}>{t('studio_warehouse.panel.cancel', 'Cancel')}</Button>
            <Button variant="danger" busy={erase.isPending} disabled={!who} onClick={doErase}>{t('studio_warehouse.panel.menu.erase', 'Erase a person')}</Button>
        </>
    );
    return (
        <Modal open role="alertdialog" size="sm" onClose={() => { if (!erase.isPending) onClose(); }} footer={footer}
            title={t('studio_warehouse.panel.erase_title', 'Erase a person from "{table}"?', { table: tableName })}
            description={t('studio_warehouse.panel.erase_note_rule', 'Every row in which {fields} holds this value, as a whole, is deleted from the raw data and its copies, and a later load does not bring those rows back. An e-mail address is found whatever its capitals; any other value must match exactly, capitals included. A part of a value matches nothing. This cannot be undone and is recorded in the audit log.', { fields: subjectNames.join(', ') })}>
            <div className="flex flex-col gap-1">
                <TextField value={subject} aria-label={t('studio_warehouse.panel.erase_subject', 'The person\'s identifier (for example an e-mail address)')} onChange={(e) => setSubject(e.target.value)} />
                {!who ? <span role="status" className="text-xs text-[var(--text-secondary)]">{t('studio_warehouse.panel.erase_need_subject', 'Type the person\'s identifier first.')}</span> : null}
                {who && notFound === who ? <span role="status" className="text-xs text-[var(--text-secondary)]">{t('studio_warehouse.panel.erase_none', 'Nobody with this value was found in {fields}. Nothing was deleted; check the value and try again.', { fields: subjectNames.join(', ') })}</span> : null}
            </div>
        </Modal>
    );
}
