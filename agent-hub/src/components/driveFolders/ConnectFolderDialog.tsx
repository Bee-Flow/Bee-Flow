// "Connect a folder": where the folder is (only the places the administrator allows; skipped when there is one), then
// the folder itself in the picker, and one primary action that connects it. The name in Bee Flow is the folder's own;
// renaming is on the connected folder's row.

import { useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useConnectFolder, type DriveAccess, type DriveConnection, type DriveOverview } from '@/api/queries/driveFolders';
import AccessChoice from './admin/AccessChoice';
import DriveProblemNote from './DriveProblemNote';
import FolderPicker, { rootChoice, type PickedFolder } from './FolderPicker';
import { ceilingOf, connectBodyOf, placesOf, type Place } from './connectPlaces';
import { ProviderGlyph, providerName } from './driveLook';
import { PRIMARY_ACTION, QUIET_ACTION, ROW_BUTTON, SECONDARY_ACTION } from './driveUi';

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

/** The provider ids already connected from this provider, marked in the picker. */
function connectedIdsOf(overview: DriveOverview, place: Place | null): ReadonlySet<string> {
    if (!place) return new Set();
    return new Set(overview.connections.filter((c) => c.provider === place.provider && c.providerId).map((c) => String(c.providerId)));
}

/** Read only or read and write, offered only where the administrator allows writing for this place. */
function ConnectAccess({ overview, place, value, onChange }: { overview: DriveOverview; place: Place; value: DriveAccess; onChange: (next: DriveAccess) => void }) {
    const { t } = useTranslation();
    if (ceilingOf(overview, place) !== 'read_write') return null;
    return (
        <AccessChoice name="connect-access" legend={t('documents_drives.connect.access_legend')} value={value} onChange={onChange}
            hint={t('documents_drives.connect.access_hint', { provider: providerName(t, place.provider) })} />
    );
}

/** The access to send: read and write only when chosen where it is allowed (nothing: the server's read only). */
const accessOf = (overview: DriveOverview, place: Place, access: DriveAccess): { access?: DriveAccess } =>
    (access === 'read_write' && ceilingOf(overview, place) === 'read_write' ? { access } : {});

interface Props { overview: DriveOverview; onClose: () => void; onConnected?: (c: DriveConnection) => void }

export default function ConnectFolderDialog({ overview, onClose, onConnected }: Props) {
    const { t } = useTranslation();
    const places = placesOf(overview);
    const first = places.length === 1 ? places[0] : null;
    const [place, setPlace] = useState<Place | null>(first);
    const [choice, setChoice] = useState<PickedFolder | null>(first ? rootChoice(placeTitle(t, first), first.kind === 'location') : null);
    const connect = useConnectFolder();
    const sending = useRef(false);
    const [access, setAccess] = useState<DriveAccess>('read');

    const pickPlace = (p: Place | null) => {
        setPlace(p);
        setChoice(p ? rootChoice(placeTitle(t, p), p.kind === 'location') : null);
        connect.reset();
    };
    const submit = () => {
        if (!place || !choice?.connectable || sending.current) return;
        sending.current = true;
        connect.mutate({ ...connectBodyOf(place, choice), ...accessOf(overview, place, access) }, {
            onSuccess: (result) => {
                toast.success(result.alreadyConnected ? t('documents_drives.connect.already') : t('documents_drives.connect.done', { label: result.connection.label ?? choice.name }));
                onConnected?.(result.connection);
                onClose();
            },
            onSettled: () => { sending.current = false; },
        });
    };
    const footer = (
        <>
            <button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.cancel')}</button>
            {place && (
                <button type="button" className={`${PRIMARY_ACTION} max-w-full`} disabled={!choice?.connectable || connect.isPending} onClick={submit}>
                    <span className="truncate">{choice ? t('documents_drives.connect.submit_named', { name: choice.name }) : t('documents_drives.connect.submit')}</span>
                </button>
            )}
        </>
    );
    return (
        <Modal open onClose={onClose} size="lg" title={t('documents_drives.connect.title')}
            description={place ? undefined : t('documents_drives.connect.where')} footer={footer}>
            {!place && <PlaceStep places={places} onPick={pickPlace} />}
            {place && (
                <div className="flex flex-col gap-3">
                    {places.length > 1 && (
                        <div><button type="button" className={QUIET_ACTION} onClick={() => pickPlace(null)}><ArrowLeft size={15} aria-hidden="true" />{t('documents_drives.connect.other_place')}</button></div>
                    )}
                    <FolderPicker key={place.key} source="person" provider={place.provider} location={place.location ?? null}
                        view={place.kind === 'shared' ? 'shared' : 'mine'} rootName={placeTitle(t, place)} rootConnectable={place.kind === 'location'}
                        locations={overview.providers[place.provider].locations} connectedIds={connectedIdsOf(overview, place)}
                        onChange={(c) => { setChoice(c); connect.reset(); }} />
                    <ConnectAccess overview={overview} place={place} value={access} onChange={setAccess} />
                    {connect.isError && <DriveProblemNote error={connect.error} provider={place.provider} at={connect.submittedAt} />}
                </div>
            )}
        </Modal>
    );
}
