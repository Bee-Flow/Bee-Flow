// The organisation's published automation forms (GET /api/automation/forms),
// as the Studio sidebar lists them: read when the forms page opens or the
// person comes back from Studio. A refusal reads as null: the row still opens
// the directory.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { RefusedError } from '../mutate';
import { apiRequest } from '../typedRequest';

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
    return Array.isArray(data?.forms) ? data.forms as F[] : [];
}

export function usePublishedFormsRead<F>() {
    const qc = useQueryClient();
    return useCallback(() => qc.fetchQuery<F[] | null>({
        queryKey: PUBLISHED_FORMS_KEY,
        queryFn: () => readPublishedForms<F>(),
        staleTime: 0,
        retry: false,
    }), [qc]);
}

/** The same published forms as a query, for a reader that renders them (the search's Toolbox group). */
export function usePublishedForms<F>(enabled: boolean) {
    return useQuery<F[] | null>({
        queryKey: PUBLISHED_FORMS_KEY,
        queryFn: () => readPublishedForms<F>(),
        enabled,
        retry: false,
    });
}
