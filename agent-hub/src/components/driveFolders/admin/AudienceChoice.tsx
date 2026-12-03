// Who sees a shared location: everyone in the organisation, or the groups ticked here (the organisation's own groups).

import useTranslation from '@/hooks/useTranslation';
import { useOrgGroups, type LocationAudience } from '@/api/queries/driveFolders';
import { HINT_TEXT } from '../driveUi';

const OPTION = 'inline-flex items-center gap-2 min-h-9 pointer-coarse:min-h-11 pr-3 text-[13px] text-[var(--text-primary)] cursor-pointer';

export default function AudienceChoice({ value, onChange }: { value: LocationAudience; onChange: (next: LocationAudience) => void }) {
    const { t } = useTranslation();
    const groups = useOrgGroups(value.mode === 'groups');
    const toggle = (id: string) => onChange({ mode: 'groups', groupIds: value.groupIds.includes(id) ? value.groupIds.filter((g) => g !== id) : [...value.groupIds, id] });
    return (
        <fieldset className="m-0 border-0 p-0">
            <legend className="mb-0.5 p-0 text-[12.5px] font-medium text-[var(--text-secondary)]">{t('documents_drives.loc.audience')}</legend>
            <div className="flex flex-wrap gap-x-4">
                <label className={OPTION}>
                    <input type="radio" name="drive-audience" checked={value.mode === 'everyone'} onChange={() => onChange({ mode: 'everyone', groupIds: [] })} className="size-4 accent-[var(--ui-primary)]" />
                    {t('documents_drives.loc.audience_everyone')}
                </label>
                <label className={OPTION}>
                    <input type="radio" name="drive-audience" checked={value.mode === 'groups'} onChange={() => onChange({ mode: 'groups', groupIds: value.groupIds })} className="size-4 accent-[var(--ui-primary)]" />
                    {t('documents_drives.loc.audience_groups')}
                </label>
            </div>
            {value.mode === 'groups' && (
                <div className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-[var(--border-default)] px-3 py-1">
                    {groups.isPending && <p role="status" className={HINT_TEXT}>{t('documents_drives.loc.groups_loading')}</p>}
                    {groups.isSuccess && !groups.data.length && <p className={HINT_TEXT}>{t('documents_drives.loc.groups_none')}</p>}
                    {(groups.data ?? []).map((g) => (
                        <label key={g.id} className={`${OPTION} flex`}>
                            <input type="checkbox" checked={value.groupIds.includes(g.id)} onChange={() => toggle(g.id)} className="size-4 accent-[var(--ui-primary)]" />
                            <span className="truncate">{g.name || g.id}</span>
                        </label>
                    ))}
                </div>
            )}
        </fieldset>
    );
}
