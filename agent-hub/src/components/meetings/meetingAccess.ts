import { makeCanUse } from '@/components/admin/Studio/studioGates';

/** The user fields the meeting gate reads. */
export interface MeetingAccessUser {
    featureFlags?: { meeting_notes?: boolean } | null;
    canUseFeature?: Record<string, boolean | null | undefined> | null;
    permissions?: readonly string[] | null;
    betaFeatures?: readonly unknown[] | null;
}

/**
 * ONE answer to "may this person use Meetings": the installation has the
 * licence, the organisation is in the programme (the server-resolved
 * canUseFeature map), and the person's role holds `use_meeting_notes`.
 * The Meetings row, the Studio section and the Ctrl+Shift+M palette all ask
 * this, so none of them can open what another one hides.
 */
export function canUseMeetingNotes({ user, hasLicenseFeature, hasPermission }: {
    user: MeetingAccessUser | null | undefined;
    hasLicenseFeature: (feature: string) => boolean;
    hasPermission: (permission: string) => boolean;
}): boolean {
    if (user?.featureFlags?.meeting_notes === false) return false;
    const canUse = makeCanUse({
        canUseFeature: user?.canUseFeature ?? null,
        permissions: user?.permissions ?? null,
        betaFeatures: (user?.betaFeatures ?? null) as readonly string[] | null,
    });
    return hasLicenseFeature('meeting_notes') && canUse('meeting_notes') && hasPermission('use_meeting_notes');
}

/** The plain role check used where no resolver is passed in: 'all' or the permission itself. */
export function permissionCheck(user: { permissions?: readonly string[] | null } | null | undefined) {
    return (permission: string): boolean => {
        const perms = user?.permissions || [];
        return perms.includes('all') || perms.includes(permission);
    };
}
