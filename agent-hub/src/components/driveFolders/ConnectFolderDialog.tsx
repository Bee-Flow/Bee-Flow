// "Connect a folder": where the folder is (only the places the administrator allows), the folder itself through the
// picker, a name in Bee Flow, connect. One step at a time, with Back.

import { useState } from 'react';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useConnectFolder, type DriveConnection, type DriveOverview, type VisibleLocation } from '@/api/queries/driveFolders';
import DriveProblemNote from './DriveProblemNote';
import FolderPicker, { type PickedFolder } from './FolderPicker';
import { connectBodyOf, placesOf, type Place } from './connectPlaces';
import { ProviderGlyph, providerName } from './driveLook';
import { FIELD_LABEL, HINT_TEXT, PRIMARY_ACTION, ROW_BUTTON, SECONDARY_ACTION, TEXT_INPUT } from './driveUi';

function placeTitle(t: TranslateFn, place: Place): string {
    if (place.kind === 'location') return place.location?.label ?? '';
    if (place.kind === 'shared') return t('documents_drives.picker.shared_with_me');
    return t('documents_drives.connect.place_own', { provider: providerName(t, place.provider) });
}

function placeSub(t: TranslateFn, place: Place): string {
    if (place.kind === 'location') return t('documents_drives.connect.place_location', { provider: providerName(t, place.provider) });
    if (place.kind === 'shared') return t('documents_drives.connect.place_shared');
    return '';
}

function PlaceStep({ places, onPick }: { places: Place[]; onPick: (p: Place) => void }) {
    const { t } = useTranslation();
    return (
        <div>
            <p className="m-0 mb-2 text-[13px] text-[var(--text-secondary)]">{t('documents_drives.connect.allowed_note')}</p>
            <ul className="m-0 p-0 list-none" aria-label={t('documents_drives.connect.where')}>
                {places.map((p) => (
                    <li key={p.key}>
                        <button type="button" className={ROW_BUTTON} onClick={() => onPick(p)}>
                            <span className="grid size-9 place-items-center"><ProviderGlyph provider={p.provider} size={20} /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13.5px] text-[var(--text-primary)]">{placeTitle(t, p)}</span>
                                {placeSub(t, p) && <span className="block truncate text-[12px] text-[var(--text-tertiary)]">{placeSub(t, p)}</span>}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface NameStepProps { place: Place; picked: PickedFolder; onDone: (c: DriveConnection) => void; onBack: () => void }

function NameStep({ place, picked, onDone, onBack }: NameStepProps) {
    const { t } = useTranslation();
    const connect = useConnectFolder();
    const [label, setLabel] = useState(picked.name);
    const submit = async () => {
        try {
            const result = await connect.mutateAsync(connectBodyOf(place, picked, label));
            toast.success(result.alreadyConnected ? t('documents_drives.connect.already') : t('documents_drives.connect.done', { label: result.connection.label ?? label }));
            onDone(result.connection);
        } catch { /* shown below from the mutation's error */ }
    };
    return (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <div>
                <label className={FIELD_LABEL} htmlFor="drive-connect-label">{t('documents_drives.label')}</label>
                <input id="drive-connect-label" className={TEXT_INPUT} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
                <p className={HINT_TEXT}>{t('documents_drives.label_hint', { provider: providerName(t, place.provider) })}</p>
            </div>
            {connect.isError && <DriveProblemNote error={connect.error} provider={place.provider} at={connect.submittedAt} />}
            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={SECONDARY_ACTION} onClick={onBack}>{t('documents_drives.back')}</button>
                <button type="submit" className={PRIMARY_ACTION} disabled={connect.isPending}>{t('documents_drives.connect.submit')}</button>
            </div>
        </form>
    );
}

function rootNameOf(t: TranslateFn, place: Place): string {
    return placeTitle(t, place);
}

interface Props { overview: DriveOverview; onClose: () => void; onConnected?: (c: DriveConnection) => void }

export default function ConnectFolderDialog({ overview, onClose, onConnected }: Props) {
    const { t } = useTranslation();
    const places = placesOf(overview);
    const [place, setPlace] = useState<Place | null>(places.length === 1 ? places[0] : null);
    const [picked, setPicked] = useState<PickedFolder | null>(null);
    const locations: VisibleLocation[] = place ? overview.providers[place.provider].locations : [];
    const back = () => (picked ? setPicked(null) : setPlace(null));
    return (
        <Modal open onClose={onClose} size="lg" title={t('documents_drives.connect.title')}
            description={place ? undefined : t('documents_drives.connect.where')}
            footer={<button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.cancel')}</button>}>
            {!place && <PlaceStep places={places} onPick={setPlace} />}
            {place && !picked && (
                <div className="flex flex-col gap-3">
                    <FolderPicker key={place.key} source="person" provider={place.provider} location={place.location ?? null}
                        view={place.kind === 'shared' ? 'shared' : 'mine'} rootName={rootNameOf(t, place)}
                        rootConnectable={place.kind === 'location'} locations={locations} onChoose={setPicked} />
                    {places.length > 1 && <div><button type="button" className={SECONDARY_ACTION} onClick={back}>{t('documents_drives.back')}</button></div>}
                </div>
            )}
            {place && picked && <NameStep place={place} picked={picked} onBack={back} onDone={(c) => { onConnected?.(c); onClose(); }} />}
        </Modal>
    );
}
