import { useAdminTabAccess } from '@/components/admin/dashboard/useAdminTabAccess';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import useTranslation from '@/hooks/useTranslation';
import { canOpenProjects } from '@/authedApp/projectsAccess';
import { useMoreAccess } from '@/authedApp/useMoreAccess';
import { useStudioPage } from '@/authedApp/useStudioPage';
import { searchPlaces, type SearchPlace } from './searchPlaces';

type Check = (id: string) => boolean;
type PlacesUser = (NonNullable<Parameters<typeof useMoreAccess>[0]['user']> & { role?: string | null; featureFlags?: { projects?: boolean } }) | null | undefined;

/** The places the search may name for this person: what their menu has, More and the account included. */
export function useSearchPlaces({ user, hasPermission, isMobile, currentPage }: {
    user: PlacesUser;
    hasPermission: Check;
    isMobile: boolean;
    currentPage?: string;
}): SearchPlace[] {
    const { t } = useTranslation();
    const { hasFeature } = useLicenseContext();
    const { access } = useMoreAccess({ user, hasPermission, isMobile, currentPage });
    const studioPage = useStudioPage({ user, hasPermission, isMobile });
    const { canOpenDashboard } = useAdminTabAccess(user);
    const projects = canOpenProjects({ user, hasLicenseFeature: hasFeature });
    return searchPlaces(t, { more: access, studioPage, projects, admin: canOpenDashboard && !isMobile && !access.simpleMode });
}
