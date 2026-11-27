// Organisation groups for a picker — the ONE read of GET /api/groups/picker
// (server routes/groupPicker.mts): a member gets the groups they are in, someone
// who manages agents, users or the organisation every group of it. The admin
// directory (GET /auth/groups) refuses members, which left their "share with a
// group" pickers empty, so pickers read this list instead.
//
// The pickers that offer "share with a group" each used to carry their own
// copy of this fetch. They all treat a refusal (no session, the feature is
// off) as "no groups to offer", which is why the
// reader answers null on a non-2xx instead of throwing: a caller that keeps
// what it has on a refusal can, and one that wants an empty list writes
// `?? []`. A network failure still throws, as the hand-written copies did.

import { useQuery } from '@tanstack/react-query';
import { API_BASE, authFetch } from '../../utils/helpers';

/** One group row as the picker list returns it; pickers read id and name. */
export interface OrgGroup {
    id: string;
    name?: string;
    organizationId?: string | null;
    [key: string]: unknown;
}

const orgGroupKeys = {
    all: ['orgGroups'] as const,
    list: () => [...orgGroupKeys.all, 'list'] as const,
};

/** The rows of an answer: a bare array, or `{ groups: [...] }`; anything else is none. */
export function groupRowsOf(data: unknown): OrgGroup[] {
    if (Array.isArray(data)) return data as OrgGroup[];
    const groups = (data as { groups?: unknown } | null)?.groups;
    return Array.isArray(groups) ? (groups as OrgGroup[]) : [];
}

const PICKER_URL = '/api/groups/picker';

/** The raw answer of the picker list, for a reader that checks `res.ok` itself (the agent editor's bootstrap). */
export function fetchPickerGroups(signal?: AbortSignal): Promise<Response> {
    return authFetch(`${API_BASE}${PICKER_URL}`, signal ? { signal } : undefined);
}

/** The groups the caller may pick, or null when the server refused (non-2xx). */
export async function readOrgGroups(signal?: AbortSignal): Promise<OrgGroup[] | null> {
    const res = await fetchPickerGroups(signal);
    if (!res.ok) return null;
    return groupRowsOf(await res.json());
}

/** The caller's org groups through the shared cache; a refusal reads as []. */
export function useOrgGroupsQuery(enabled = true) {
    return useQuery<OrgGroup[], Error>({
        queryKey: orgGroupKeys.list(),
        queryFn: async ({ signal }) => (await readOrgGroups(signal)) ?? [],
        enabled,
    });
}
