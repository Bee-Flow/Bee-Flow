// The shared locations of one provider: the list (name, where, who sees it, how many people connected it), add,
// change and remove with a confirmation.

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { type DriveProvider } from '@/api/queries/driveFolders';
import { useOrgGroups, type AdminLocation, type LocationInput, type OrgGroup } from '@/api/queries/drivePolicy';
import { accessLabel, BADGE } from '../driveLook';
import { HINT_TEXT, ICON_ACTION, SECONDARY_ACTION } from '../driveUi';
import { RemoveLocationDialog } from './AdminDialogs';
import LocationDialog from './LocationDialog';

function audienceText(t: TranslateFn, l: AdminLocation, groups: OrgGroup[]): string {
    if (l.audience.mode === 'everyone') return t('documents_drives.admin.for_everyone');
    const names = l.audience.groupIds.map((id) => groups.find((g) => g.id === id)?.name || id);
    return t('documents_drives.admin.for_groups', { names: names.join(', ') });
}

function connectedText(t: TranslateFn, n: number): string {
    if (n === 0) return t('documents_drives.admin.connected_none');
    return n === 1 ? t('documents_drives.admin.connected_one') : t('documents_drives.admin.connected_many', { count: n });
}

interface RowProps { location: AdminLocation; groups: OrgGroup[]; onEdit: () => void; onRemove: () => void }

function LocationRow({ location, groups, onEdit, onRemove }: RowProps) {
    const { t } = useTranslation();
    const where = location.path ?? t('documents_drives.admin.onedrive_folder');
    return (
        <li className="flex items-center gap-2 border-b border-[var(--border-subtle)] py-2 last:border-b-0" data-location={location.id}>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="line-clamp-2 break-words text-[13.5px] font-medium text-[var(--text-primary)]">{location.label}</span>
                    <span className={BADGE}>{accessLabel(t, location.access)}</span>
                </div>
                <p className="m-0 mt-0.5 break-words text-[12px] leading-snug text-[var(--text-secondary)]">
                    {where} · {audienceText(t, location, groups)} · {connectedText(t, location.connectedPeople)}
                </p>
            </div>
            <button type="button" className={ICON_ACTION} onClick={onEdit} aria-label={t('documents_drives.admin.location_edit', { label: location.label })}><Pencil size={16} aria-hidden="true" /></button>
            <button type="button" className={ICON_ACTION} onClick={onRemove} aria-label={t('documents_drives.admin.location_remove', { label: location.label })}><Trash2 size={16} aria-hidden="true" /></button>
        </li>
    );
}

type Editing = { kind: 'add' } | { kind: 'edit' | 'remove'; location: AdminLocation } | null;

interface Props {
    provider: DriveProvider;
    locations: AdminLocation[];
    homeOrg: boolean;
    busy: boolean;
    /** Save the whole list; resolves once saved. */
    onSave: (locations: LocationInput[]) => Promise<boolean>;
}

const asInput = ({ connectedPeople: _n, ...l }: AdminLocation): LocationInput => l;

export default function SharedLocations({ provider, locations, homeOrg, busy, onSave }: Props) {
    const { t } = useTranslation();
    const groups = useOrgGroups(locations.some((l) => l.audience.mode === 'groups'));
    const [editing, setEditing] = useState<Editing>(null);
    const saveOne = async (input: LocationInput) => {
        const next = input.id ? locations.map((l) => (l.id === input.id ? input : asInput(l))) : [...locations.map(asInput), input];
        if (await onSave(next)) setEditing(null);
    };
    const remove = async (id: string) => {
        if (await onSave(locations.filter((l) => l.id !== id).map(asInput))) setEditing(null);
    };
    return (
        <div>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 basis-56">
                    <h4 className="m-0 text-[13.5px] font-semibold text-[var(--text-primary)]">{t('documents_drives.admin.locations_title')}</h4>
                    <p className={HINT_TEXT}>{t('documents_drives.admin.locations_desc')}</p>
                </div>
                <button type="button" className={SECONDARY_ACTION} onClick={() => setEditing({ kind: 'add' })}><Plus size={15} aria-hidden="true" />{t('documents_drives.admin.location_add')}</button>
            </div>
            {locations.length
                ? <ul className="m-0 mt-1 p-0 list-none">{locations.map((l) => <LocationRow key={l.id} location={l} groups={groups.data ?? []} onEdit={() => setEditing({ kind: 'edit', location: l })} onRemove={() => setEditing({ kind: 'remove', location: l })} />)}</ul>
                : <p className="m-0 mt-2 text-[13px] text-[var(--text-secondary)]">{t('documents_drives.admin.locations_empty')}</p>}
            {(editing?.kind === 'add' || editing?.kind === 'edit') && (
                <LocationDialog provider={provider} location={editing.kind === 'edit' ? editing.location : null} homeOrg={homeOrg} busy={busy}
                    onSave={(input) => void saveOne(input)} onClose={() => setEditing(null)} />
            )}
            {editing?.kind === 'remove' && (
                <RemoveLocationDialog provider={provider} location={editing.location} onConfirm={() => remove(editing.location.id)} onCancel={() => setEditing(null)} />
            )}
        </div>
    );
}
