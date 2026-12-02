// The organisation's published automation forms (GET /api/automation/forms), as
// far as this person can fill them in. A refusal reads as null.

import { useQuery } from '@tanstack/react-query';
import { RefusedError } from '../mutate';
import { apiRequest } from '../typedRequest';
import { openableForms } from '../../utils/openableForms';

const PUBLISHED_FORMS_KEY = ['automation', 'forms', 'published'] as const;

async function readPublishedForms<F>(): Promise<F[] | null> {
    let res: Response;
    try {
        res = await apiRequest('GET /api/automation/forms');
    } catch (err) {
        if (err instanceof RefusedError) return null;
        throw err;
    }
    const data = await res.json();
    return openableForms<F>(data?.forms);
}

/** The forms this person can fill in: the menu's More, the search. Null when the list was refused. */
export function usePublishedForms<F>(enabled: boolean) {
    return useQuery<F[] | null>({
        queryKey: PUBLISHED_FORMS_KEY,
        queryFn: () => readPublishedForms<F>(),
        enabled,
        retry: false,
    });
}
