import { useOptionalSession } from '@/authedApp/SessionContext';
import { morePlaces, type MorePlace } from '@/authedApp/morePlaces';
import { useAdminTabAccess } from '@/components/admin/dashboard/useAdminTabAccess';
import { placeGates } from '@/components/shell/sidebar/sidebarNav';
import { useSidebarAccess } from '@/components/shell/sidebar/useSidebarAccess';
import { useTheme } from '@/components/appearance/ThemeContext';
import { useTranslation } from '@/hooks/useTranslation';
import { buildsAgents } from '@/utils/agentRights';
import type { AuthedUser } from '@/AuthedApp.types';

/** What of Bee Flow this person has, as their menu shows it: Help explains exactly that, and nothing they cannot open. */
export interface HelpAccess {
    user: AuthedUser | null;
    /** Projects and Tasks are places of the menu. */
    projects: boolean;
    meetings: boolean;
    /** The places behind More, in their order (none: no More row). */
    more: MorePlace[];
    /** The Studio half of the switch at the top of the menu. */
    studio: boolean;
    /** The Admin half of the switch, and "Admin dashboard" in the account menu. */
    admin: boolean;
    /** May make agents of their own (the New agent button; not on a phone). */
    buildsAgents: boolean;
    /** The organisation fixed the look: no Light, Dark or System to choose. */
    lookLocked: boolean;
    isMobile: boolean;
}

/**
 * The answers the menu itself uses (useSidebarAccess, placeGates, useAdminTabAccess), so a guide never shows a
 * place the menu leaves out, and a place that appears in the menu gets its guide.
 */
export function useHelpAccess(isMobile: boolean): HelpAccess {
    const { t } = useTranslation();
    const user = useOptionalSession()?.user ?? null;
    const access = useSidebarAccess({ user, isMobile });
    const { canOpenDashboard } = useAdminTabAccess(user);
    const simpleMode = !!user?.simpleMode;
    const theme = useTheme();
    const { showProjects, showMeetings } = placeGates({
        simpleMode, hasLicenseFeature: access.hasLicenseFeature, projectsFlag: user?.featureFlags?.projects, meetingsRight: access.more.meetings,
    });
    return {
        user,
        projects: showProjects,
        meetings: showMeetings,
        more: morePlaces(t, access.more),
        studio: access.canSeeStudio && access.studioSections.length > 0,
        admin: canOpenDashboard && !isMobile && !simpleMode,
        buildsAgents: !isMobile && buildsAgents(access.hasPermission),
        lookLocked: theme.allowUserOverride === false,
        isMobile,
    };
}
