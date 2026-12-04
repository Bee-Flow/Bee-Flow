// The admin dashboard's pages and tabs as places of the one search, for someone
// who may open the dashboard (the 'admin' place is theirs: useSearchPlaces).
// They come from the dashboard's own view model, which lives in the admin
// chunk: it is loaded, and its requests leave, only once the overlay is open.
// The answer is kept for the next time the overlay opens.

import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import type { SearchPlace } from './searchPlaces';

const AdminSearchPlacesSource = lazy(() => import('@/components/admin/dashboard/AdminSearchPlacesSource'));

/** The places with the admin pages after them, and the element that reads them (render it while open). */
export function useAdminSearchPlaces(isOpen: boolean, places: SearchPlace[]): { places: SearchPlace[]; source: ReactNode } {
    const [admin, setAdmin] = useState<SearchPlace[]>([]);
    const wanted = places.some((place) => place.id === 'admin');
    const all = useMemo(() => (wanted && admin.length > 0 ? [...places, ...admin] : places), [wanted, admin, places]);
    const source = isOpen && wanted ? <Suspense fallback={null}><AdminSearchPlacesSource onPlaces={setAdmin} /></Suspense> : null;
    return { places: all, source };
}
