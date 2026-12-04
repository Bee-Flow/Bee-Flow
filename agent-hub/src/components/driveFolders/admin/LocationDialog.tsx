// Adding or changing a shared location: the folder (chosen with the administrator's own drive account), its name in
// Bee Flow, read only or read and write, and who sees it.

import { useState } from 'react';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DriveAccess, DriveProvider } from '@/api/queries/driveFolders';
import type { AdminLocation, LocationAudience, LocationInput } from '@/api/queries/drivePolicy';
import FolderPicker, { type PickedFolder } from '../FolderPicker';
import { FolderGlyph, providerName } from '../driveLook';
import { FIELD_LABEL, HINT_TEXT, PRIMARY_ACTION, QUIET_ACTION, SECONDARY_ACTION, TEXT_INPUT } from '../driveUi';
import AccessChoice from './AccessChoice';
import AudienceChoice from './AudienceChoice';

/** The folder a location points at: a Nextcloud path, or a OneDrive drive and item. */
interface Target { path?: string; driveId?: string; itemId?: string; name: string }

function targetOf(location: AdminLocation | null): Target | null {
    if (!location) return null;
    return { path: location.path, driveId: location.driveId, itemId: location.itemId, name: location.path ?? location.label };
}

function targetFromPick(provider: DriveProvider, picked: PickedFolder): Target {
    return provider === 'nextcloud'
        ? { path: picked.ref, name: picked.ref ?? picked.name }
        : { driveId: picked.driveId, itemId: picked.ref, name: picked.name };
}

function problemOf(t: TranslateFn, target: Target | null, label: string, audience: LocationAudience): string | null {
    if (!target) return t('documents_drives.loc.folder_missing');
    if (!label.trim()) return t('documents_drives.loc.label_missing');
    if (audience.mode === 'groups' && !audience.groupIds.length) return t('documents_drives.loc.groups_pick');
    return null;
}

function OneDriveViewTabs({ view, onView }: { view: 'mine' | 'shared'; onView: (v: 'mine' | 'shared') => void }) {
    const { t } = useTranslation();
    const tab = (v: 'mine' | 'shared', label: string) => (
        <button type="button" aria-pressed={view === v} onClick={() => onView(v)}
            className={`min-h-8 pointer-coarse:min-h-11 px-3 rounded-full border text-[12.5px] ${view === v ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)] text-[var(--ui-on-primary)]' : 'border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-primary)]'}`}>
            {label}
        </button>
    );
    return <div className="flex gap-2">{tab('mine', t('documents_drives.picker.mine'))}{tab('shared', t('documents_drives.picker.shared_with_me'))}</div>;
}

interface FolderFieldProps { provider: DriveProvider; target: Target | null; homeOrg: boolean; onTarget: (t: Target | null) => void }

function FolderField({ provider, target, homeOrg, onTarget }: FolderFieldProps) {
    const { t } = useTranslation();
    const [picking, setPicking] = useState(!target);
    const [view, setView] = useState<'mine' | 'shared'>('mine');
    if (!homeOrg) return <p className={HINT_TEXT}>{target?.name ?? ''} {t('documents_drives.admin.other_org')}</p>;
    if (!picking && target) {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <FolderGlyph />
                <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--text-primary)]" title={target.name}>{target.name}</span>
                <button type="button" className={QUIET_ACTION} onClick={() => { setPicking(true); onTarget(null); }}>{t('documents_drives.loc.folder_change')}</button>
            </div>
        );
    }
    const changeView = (v: 'mine' | 'shared') => { setView(v); onTarget(null); };
    return (
        <div className="flex flex-col gap-2">
            <p className={`${HINT_TEXT} mt-0`}>{t('documents_drives.loc.folder_hint')}</p>
            {provider === 'onedrive' && <OneDriveViewTabs view={view} onView={changeView} />}
            <FolderPicker key={`${provider}:${view}`} source="admin" provider={provider} view={view}
                rootName={view === 'shared' ? t('documents_drives.picker.shared_with_me') : providerName(t, provider)}
                rootConnectable={false} onChange={(p) => onTarget(p ? targetFromPick(provider, p) : null)} />
        </div>
    );
}

interface Props {
    provider: DriveProvider;
    location: AdminLocation | null;
    homeOrg: boolean;
    busy: boolean;
    onSave: (input: LocationInput) => void;
    onClose: () => void;
}

export default function LocationDialog({ provider, location, homeOrg, busy, onSave, onClose }: Props) {
    const { t } = useTranslation();
    const [target, setTarget] = useState<Target | null>(targetOf(location));
    const [label, setLabel] = useState(location?.label ?? '');
    const [access, setAccess] = useState<DriveAccess>(location?.access ?? 'read');
    const [audience, setAudience] = useState<LocationAudience>(location?.audience ?? { mode: 'everyone', groupIds: [] });
    const [tried, setTried] = useState(false);
    const problem = problemOf(t, target, label, audience);
    const submit = () => {
        setTried(true);
        if (problem || !target) return;
        const { name: _name, ...where } = target;
        onSave({ ...(location ? { id: location.id } : {}), label: label.trim(), access, audience, ...where });
    };
    // The name follows the chosen folder until the administrator types one of their own.
    const [autoLabel, setAutoLabel] = useState(location ? null : '');
    const chooseTarget = (next: Target | null) => {
        setTarget(next);
        if (autoLabel === null || label !== autoLabel) return;
        const name = next ? (next.name.split('/').filter(Boolean).pop() ?? next.name) : '';
        setLabel(name);
        setAutoLabel(name);
    };
    const footer = (
        <>
            <button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.cancel')}</button>
            <button type="button" className={PRIMARY_ACTION} disabled={busy} onClick={submit}>{t(location ? 'documents_drives.save' : 'documents_drives.loc.add')}</button>
        </>
    );
    return (
        <Modal open onClose={onClose} size="lg" title={t(location ? 'documents_drives.loc.title_edit' : 'documents_drives.loc.title_add')} footer={footer}>
            <div className="flex flex-col gap-4">
                <div>
                    <span className={FIELD_LABEL}>{t('documents_drives.loc.folder')}</span>
                    <FolderField provider={provider} target={target} homeOrg={homeOrg} onTarget={chooseTarget} />
                </div>
                <div>
                    <label className={FIELD_LABEL} htmlFor="drive-location-label">{t('documents_drives.label')}</label>
                    <input id="drive-location-label" className={TEXT_INPUT} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
                    <p className={HINT_TEXT}>{t('documents_drives.label_hint', { provider: providerName(t, provider) })}</p>
                </div>
                <AccessChoice name="drive-location-access" legend={t('documents_drives.loc.access')} value={access} onChange={setAccess} hint={t('documents_drives.admin.write_hint')} />
                <AudienceChoice value={audience} onChange={setAudience} />
                {tried && problem && <p role="alert" className="m-0 text-[13px] font-medium text-[var(--text-primary)]">{problem}</p>}
            </div>
        </Modal>
    );
}
