// The UI locales the person can pick from (GET /api/languages/user/locales).
// A failure or a non-array answer is an empty list: Preferences then shows no
// language row (it only renders with more than one locale).

import { useQuery } from '@tanstack/react-query';
import { API_BASE, authFetch } from '../../utils/helpers';
import { apiRequest } from '../typedRequest';

export function useUiLocales<L>() {
    return useQuery<L[], Error>({
        queryKey: ['settings', 'ui-locales'] as const,
        queryFn: async () => {
            try {
                const res = await authFetch(`${API_BASE}/api/languages/user/locales`);
                const data: unknown = await res.json();
                return Array.isArray(data) ? data : [];
            } catch (e) {
                console.warn('[Preferences] load locales failed', e);
                return [];
            }
        },
        staleTime: 0,
        retry: false,
    });
}

/**
 * Save the language the person picked on their own account (PUT /api/languages/user/locale), so what
 * the server writes to them (notifications, mail) is in it too. The screen has switched already; a
 * failure only leaves the account's language as it was.
 */
export async function saveOwnLocale(locale: string): Promise<void> {
    try {
        await apiRequest('PUT /api/languages/user/locale', { body: { locale } });
    } catch (e) {
        console.warn('[Preferences] saving the account language failed', e);
    }
}
