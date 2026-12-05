import { useEffect, useRef, useState } from 'react';
import { usePublishedForms } from '@/api/queries/automationForms';
import { usePublishedStudioApps, type AppDirectoryScope } from '@/api/queries/publishedStudioApps';
import { useWebpagesListQuery } from '@/api/queries/webpagesShell';
import { studioAppsApi } from '@/components/admin/Studio/AppStudio/studioAppsApi';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useApprovalsNav } from '@/components/shell/sidebar/useApprovalsNav';
import { readNavHas, writeNavHas } from '@/components/shell/sidebar/sidebarTokens';
import { isOrgAdminLike } from '@/utils/orgAdmin';
import { canSeeApps, canSeeForms, canSeeWebpages } from './appsAccess';
import { canOpenMeetings } from './meetingsAccess';
import type { MoreAccess } from './morePlaces';
import { canOpenProjects } from './projectsAccess';

type Check = (id: string) => boolean;
type MoreUser = (NonNullable<Parameters<typeof canSeeForms>[0]['user']> & AppDirectoryScope & {
    simpleMode?: boolean; featureFlags?: { projects?: boolean } | null; isAdmin?: boolean | null; orgRole?: string | null; permissions?: string[] | null;
}) | null | undefined;

interface Args {
    user: MoreUser;
    hasPermission: Check;
    isMobile: boolean;
    currentPage?: string;
}

/**
 * Whether there is something behind a place that fills up by what colleagues publish. Until the first answer it is
 * the last remembered one, so the menu does not reshuffle on every load; a failed read never changes it.
 */
function useHasSomething(key: string, enabled: boolean, count: number | null): boolean {
    const [remembered] = useState(() => readNavHas(key));
    const known = enabled && count !== null;
    useEffect(() => { if (known) writeNavHas(key, (count ?? 0) > 0); }, [key, known, count]);
    return enabled && (known ? (count ?? 0) > 0 : remembered);
}

/** Reads a list again when its own page opens, and on the way back from Studio, where such things are made. */
function useRefreshOnReturn(enabled: boolean, currentPage: string | undefined, ownPage: string, refetch: () => unknown) {
    const previous = useRef(currentPage);
    useEffect(() => {
        const prev = previous.current;
        previous.current = currentPage;
        if (enabled && prev !== currentPage && (prev === 'studio' || currentPage === ownPage)) void refetch();
    }, [enabled, currentPage, ownPage, refetch]);
}

/** A row of one of the lists, as far as the menu reads it. */
export interface NamedThing { id: string; name?: string | null; title?: string | null; description?: string | null }

type Things = readonly NamedThing[] | null | undefined;
const listsOf = (apps: Things, forms: Things, webpages: Things) => ({ apps: apps ?? null, forms: forms ?? null, webpages: webpages ?? null });

/** What of More this person has: one answer for the menu, the overview page and the search. */
export function useMoreAccess({ user, hasPermission, isMobile, currentPage }: Args) {
    const { hasFeature: hasLicenseFeature } = useLicenseContext();
    const { can, orgHas } = useEntitlements();

    const appsOn = canSeeApps({ can, orgHas, hasPermission });
    const apps = usePublishedStudioApps(studioAppsApi.listAccessible, user, appsOn);
    useRefreshOnReturn(appsOn, currentPage, 'apps', apps.refetch);
    const hasApps = useHasSomething('apps', appsOn, apps.isSuccess ? apps.data.length : null);

    const formsOn = canSeeForms({ user: user ?? null, hasLicenseFeature, hasPermission });
    const forms = usePublishedForms<NamedThing>(formsOn);
    useRefreshOnReturn(formsOn, currentPage, 'forms', forms.refetch);
    const hasForms = useHasSomething('forms', formsOn, forms.data ? forms.data.length : null);

    const webpagesOn = !isMobile && canSeeWebpages({ can, hasLicenseFeature });
    const webpages = useWebpagesListQuery<NamedThing>(webpagesOn);
    const hasWebpages = useHasSomething('webpages', webpagesOn, webpages.data ? webpages.data.length : null);

    // Someone handles approvals by licence and role, not by building anything: an assignee often builds nothing.
    const canBrowseApprovals = hasLicenseFeature('approvals') && hasPermission('use_approvals');
    const { hasApprovals } = useApprovalsNav({
        canBrowseApprovals,
        // The org scope needs an organisation: an admin without one would only collect a 403 on every poll.
        isOrgAdmin: isOrgAdminLike(user) && !!user?.organizationId,
    });

    const access: MoreAccess = {
        meetings: canOpenMeetings({ user: user ?? null, hasLicenseFeature, hasPermission }),
        tasks: canOpenProjects({ user, hasLicenseFeature }),
        apps: hasApps,
        forms: hasForms,
        webpages: hasWebpages,
        approvals: canBrowseApprovals && hasApprovals,
        learning: can('learning_center'),
        simpleMode: !!user?.simpleMode,
        isMobile,
    };
    // The lists themselves, for the menu: an item kept there wears its current name, and a place's list opens beside its row.
    return { access, lists: listsOf(apps.isSuccess ? apps.data : null, forms.data, webpages.data) };
}
