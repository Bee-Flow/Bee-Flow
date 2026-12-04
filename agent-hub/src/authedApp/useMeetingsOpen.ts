import { canOpenMeetings } from './meetingsAccess';
import { useOptionalSession } from './SessionContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';

/** Whether this person has Meetings (licence, programme and role): what is about meetings is for no one else. */
export default function useMeetingsOpen(): boolean {
    const user = useOptionalSession()?.user;
    const { hasFeature } = useLicenseContext();
    const permissions = user?.permissions ?? [];
    return !!user && canOpenMeetings({ user, hasLicenseFeature: hasFeature, hasPermission: (p) => permissions.includes('all') || permissions.includes(p) });
}
