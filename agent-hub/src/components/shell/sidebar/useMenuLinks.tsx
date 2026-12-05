// What of Studio and of the admin dashboard this person may open, as items their own menu can hold: Studio's
// sections from the gates the Studio menu itself applies, the admin pages from the dashboard's own menu (read in
// its lazy chunk, only while they are needed). Someone without Studio or without the dashboard gets none.
import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { isStudioBuilder, studioSectionLabel } from '@/components/admin/Studio/studioNav';
import { STUDIO_START_SECTION } from '@/components/admin/Studio/studioSections';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { SearchPlace } from '../searchPlaces';
import type { MenuLink, MenuSources } from './menuView';

const AdminPagesSource = lazy(() => import('@/components/admin/dashboard/AdminSearchPlacesSource'));
/** The id of a page (not of one of its tabs) among the dashboard's search places. */
const PAGE = 'admin-page:';

type Section = Parameters<typeof studioSectionLabel>[0] & { id: string; urlSegment: string; Icon?: MenuLink['Icon']; locked?: string | null };

interface Args {
    t: TranslateFn;
    locale: string;
    user: Parameters<typeof isStudioBuilder>[0];
    studioSections: readonly Section[];
    canSeeStudio: boolean;
    /** The dashboard opens for this person, on this device. */
    canOpenAdmin: boolean;
}

export function useMenuLinks({ t, locale, user, studioSections, canSeeStudio, canOpenAdmin }: Args): { links: MenuSources['links']; adminSource: (wanted: boolean) => ReactNode } {
    const [adminPages, setAdminPages] = useState<MenuLink[] | null>(null);
    const [onPlaces] = useState(() => (places: SearchPlace[]) => setAdminPages(
        places.filter((place) => place.id.startsWith(PAGE)).map((place) => ({ id: place.id.slice(PAGE.length), label: place.label, Icon: place.Icon, page: place.page })),
    ));
    const builder = isStudioBuilder(user);
    const studio = useMemo((): MenuLink[] => {
        if (!canSeeStudio) return [];
        const link = (section: Section): MenuLink => ({ id: section.id, label: studioSectionLabel(section, t, locale), Icon: section.Icon, page: `studio/${section.urlSegment}` });
        // A locked section is a signpost in Studio's own menu: it cannot be opened, so it cannot be kept.
        return [...(builder ? [link(STUDIO_START_SECTION)] : []), ...studioSections.filter((section) => !section.locked).map(link)];
    }, [canSeeStudio, builder, studioSections, t, locale]);
    const links = useMemo(() => ({ studio, admin: canOpenAdmin ? adminPages : [] }), [studio, canOpenAdmin, adminPages]);
    const adminSource = (wanted: boolean) => (canOpenAdmin && wanted ? <Suspense fallback={null}><AdminPagesSource onPlaces={onPlaces} /></Suspense> : null);
    return { links, adminSource };
}
