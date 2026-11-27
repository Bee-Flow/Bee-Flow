import { makeCanUse } from '../components/admin/Studio/studioGates';

type Check = (id: string) => boolean;

/**
 * Who has the two halves of the Apps place. One answer for the sidebar's Apps
 * row and for the tabs of the Apps page, so the row and the page cannot
 * disagree about what a person has.
 */

/** Published apps: the app_studio capability and the role's use_apps. */
export function canSeeApps({ can, hasPermission }: { can: Check; hasPermission: Check }): boolean {
    return can('app_studio') && hasPermission('use_apps');
}

/** Published forms: the role's use_forms, the automations licence and the organisation's programme. */
export function canSeeForms({ user, hasLicenseFeature, hasPermission }: {
    user: Parameters<typeof makeCanUse>[0];
    hasLicenseFeature: Check;
    hasPermission: Check;
}): boolean {
    return hasPermission('use_forms') && hasLicenseFeature('automations') && makeCanUse(user)('automations');
}
