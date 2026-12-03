// Admin, Organisation, "Folders from OneDrive and Nextcloud": per provider whether people see folders from it in Bee
// Flow, whether they may connect their own, the shared locations, and the kill switch; and what is not possible yet.
// The organisation administrator decides which folders may appear; each person then picks inside that.

import { Info } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useOrgIntegrationAvailability, type OrgIntegrationAvailability } from '@/api/queries/orgIntegrationAvailability';
import { DRIVE_PROVIDERS, type DriveProvider } from '@/api/queries/driveFolders';
import { useDrivePolicy } from '@/api/queries/drivePolicy';
import DriveProblemNote from '../DriveProblemNote';
import ProviderPolicyCard from './ProviderPolicyCard';

/** Has the organisation the provider at all? Unknown (still loading, or unreadable) counts as yes: the server decides. */
function connectedOf(provider: DriveProvider, availability: OrgIntegrationAvailability | undefined): boolean {
    if (!availability?.families) return true;
    return provider === 'nextcloud' ? !!availability.nextcloud?.bound : !!availability.families.microsoft?.available;
}

function NotPossible() {
    const { t } = useTranslation();
    return (
        <section className="flex items-start gap-2.5 rounded-xl border border-[var(--border-default)] px-4 py-3" aria-labelledby="drive-not-possible">
            <Info size={16} className="mt-0.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
            <div className="min-w-0">
                <h4 id="drive-not-possible" className="m-0 text-[13px] font-semibold text-[var(--text-primary)]">{t('documents_drives.admin.not_possible')}</h4>
                <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-4 text-[13px] leading-snug text-[var(--text-secondary)]">
                    <li>{t('documents_drives.admin.sharepoint_later')}</li>
                    <li>{t('documents_drives.admin.e2e_never')}</li>
                </ul>
            </div>
        </section>
    );
}

export default function DriveFoldersAdminPanel({ orgId, homeOrg }: { orgId: string; homeOrg: boolean }) {
    const { t } = useTranslation();
    const policy = useDrivePolicy();
    const availability = useOrgIntegrationAvailability(orgId);
    return (
        <div className="flex flex-col gap-4" data-testid="drive-folders-admin">
            <p className="m-0 max-w-[68ch] text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{t('documents_drives.admin.intro')}</p>
            {policy.isPending && <p role="status" className="m-0 text-[13px] text-[var(--text-secondary)]">{t('documents_drives.admin.loading')}</p>}
            {policy.isError && <DriveProblemNote error={policy.error} provider="onedrive" at={policy.errorUpdatedAt} onRetry={() => void policy.refetch()} />}
            {policy.isSuccess && DRIVE_PROVIDERS.map((p) => (
                <ProviderPolicyCard key={p} provider={p} view={policy.data.providers[p]} connected={connectedOf(p, availability.data)} homeOrg={homeOrg} />
            ))}
            <NotPossible />
        </div>
    );
}
