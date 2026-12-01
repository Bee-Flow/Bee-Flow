import { makeCanUse } from '../components/admin/Studio/studioGates';

type Check = (id: string) => boolean;

/**
 * Who has which tab of the Toolbox (the member place for the published apps,
 * the forms and the webpages). One answer for the sidebar's Toolbox row and
 * for the tabs of the Toolbox page, so the row and the page cannot disagree
 * about what a person has.
 */

/**
 * Published apps: the role's use_apps, and App Studio in the ORGANISATION. Using an app needs no App Studio grant
 * of one's own: an org admin gives App Studio to the group that builds, and whoever an app is published to opens it
 * (the server's requireOrgCapability). Building is Studio's, behind the person's own grant.
 */
export function canSeeApps({ can, orgHas, hasPermission }: { can: Check; orgHas?: Check; hasPermission: Check }): boolean {
    return (can('app_studio') || !!orgHas?.('app_studio')) && hasPermission('use_apps');
}

/** Published forms: the role's use_forms, the automations licence and the organisation's programme. */
export function canSeeForms({ user, hasLicenseFeature, hasPermission }: {
    user: Parameters<typeof makeCanUse>[0];
    hasLicenseFeature: Check;
    hasPermission: Check;
}): boolean {
    return hasPermission('use_forms') && hasLicenseFeature('automations') && makeCanUse(user)('automations');
}

/**
 * Webpages at all: the licence feature and the capability the server's
 * /api/webpages checks (requireCapability('webpages')). Someone with this but
 * without use_webpages sees the pages shared with them and makes none.
 */
export function canSeeWebpages({ can, hasLicenseFeature }: { can: Check; hasLicenseFeature: Check }): boolean {
    return hasLicenseFeature('webpages') && can('webpages');
}

/** Making webpages (with Bee): the above plus the role's use_webpages, the right Studio used to ask. */
export function canCreateWebpages({ can, hasLicenseFeature, hasPermission }: { can: Check; hasLicenseFeature: Check; hasPermission: Check }): boolean {
    return canSeeWebpages({ can, hasLicenseFeature }) && hasPermission('use_webpages');
}

export type ToolboxTab = 'apps' | 'forms' | 'webpages';

/** The Toolbox tabs this person has, in their order on the page. */
export function toolboxTabs({ apps, forms, webpages }: { apps: boolean; forms: boolean; webpages: boolean }): ToolboxTab[] {
    const tabs: ToolboxTab[] = [];
    if (apps) tabs.push('apps');
    if (forms) tabs.push('forms');
    if (webpages) tabs.push('webpages');
    return tabs;
}
