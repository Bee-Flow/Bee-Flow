// Who can do what with one automation: the ONLY place that knows the wire
// contract of the sharing endpoints (GET/PUT /:id/shares,
// POST /:id/transfer-owner) and of the people/group search the dialogs use
// (GET /:id/principals).
//
// `authFetch` rather than `apiClient`, like the other automation reads: the
// callers render a failure as a sentence, and the tests mock `authFetch`.

import { useMemo } from 'react';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE, authFetch } from '@/utils/helpers';
import { apiFetch } from '@/api/typedRequest';
import { logger } from '@/utils/logger';

const BASE = `${API_BASE}/api/automation`;

export type ShareRole = 'run' | 'view' | 'edit';
type PrincipalType = 'user' | 'group';

export interface Share {
    principalType: PrincipalType;
    principalId: string;
    name: string;
    memberCount: number | null;
    role: ShareRole;
    /** The person or group no longer exists; left out of the next save. */
    missing?: boolean;
}

export interface AutomationShares {
    sharesRevision?: string;
    owner: { userId: string; name: string } | null;
    shares: Share[];
    runsAs: { userId: string; name: string } | null;
    /** The viewer may change the list (the owner). null = the server did not say. */
    canManage: boolean | null;
    /** The plan includes sharing. null = the server did not say. */
    sharingAvailable: boolean | null;
}

/** One hit of the people/group search. */
export interface Principal {
    type: PrincipalType;
    id: string;
    name: string;
    detail: string | null;
    memberCount: number | null;
}

export const ROLES: readonly ShareRole[] = ['run', 'view', 'edit'];

export const automationPeopleKeys = {
    shares: (id: string) => ['automation-people', 'shares', id] as const,
    directory: (id: string, query = '') => ['automation-people', 'directory', id, query] as const,
};

/** A failed call that carries the server's error code (`feature_locked`, …). */
export class PeopleRequestError extends Error {
    status: number;
    code: string | null;
    /** The server's own sentence (HttpError messages are written for the user). */
    serverMessage: string | null;
    constructor(status: number, code: string | null, serverMessage: string | null = null) {
        super(code || `request failed (${status})`);
        this.status = status;
        this.code = code;
        this.serverMessage = serverMessage;
    }
}

function str(v: unknown): string {
    return typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : '');
}
function count(v: unknown): number | null {
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
function obj(v: unknown): Record<string, unknown> {
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
}

function person(v: unknown): { userId: string; name: string } | null {
    const o = obj(v);
    const userId = str(o.userId ?? o.id);
    if (!userId) return null;
    return { userId, name: str(o.name) || userId };
}

/** Normalise GET /:id/shares. Exported for the test; tolerant of junk. */
function parseShares(body: unknown): AutomationShares {
    const raw = obj(body);
    const shares: Share[] = [];
    for (const s of Array.isArray(raw.shares) ? raw.shares : []) {
        const o = obj(s);
        const principalType = o.principalType === 'group' ? 'group' : (o.principalType === 'user' ? 'user' : null);
        const principalId = str(o.principalId);
        const role = ROLES.includes(o.role as ShareRole) ? o.role as ShareRole : null;
        if (!principalType || !principalId || !role) continue;
        shares.push({
            principalType, principalId, role, name: str(o.name) || principalId, memberCount: count(o.memberCount),
            ...(o.missing === true ? { missing: true } : {}),
        });
    }
    // A partial or malformed list must never become the basis of a full replacement.
    if (!Array.isArray(raw.shares) || shares.length !== raw.shares.length || !person(raw.owner)) {
        throw new PeopleRequestError(502, 'invalid_shares');
    }
    const flag = (v: unknown) => (typeof v === 'boolean' ? v : null);
    return {
        owner: person(raw.owner), shares, runsAs: person(raw.runsAs),
        sharesRevision: str(raw.sharesRevision) || undefined,
        canManage: flag(raw.canManage), sharingAvailable: flag(raw.sharingAvailable),
    };
}

async function failure(res: { status: number; json: () => Promise<unknown> }): Promise<PeopleRequestError> {
    let code: string | null = null;
    let message: string | null = null;
    try {
        const body = obj(await res.json());
        const error = str(body.error);
        // An HttpError carries `code` + a sentence in `error`; the licence gate
        // sends the code itself in `error` ('feature_locked', 'feature_disabled').
        code = str(body.code) || (/^[a-z_]+$/.test(error) ? error : null);
        message = body.code ? error || null : null;
    } catch (err) { logger.debug('no body', err); }
    return new PeopleRequestError(res.status, code, message);
}

async function fetchShares(id: string, signal?: AbortSignal): Promise<AutomationShares> {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/shares`, { signal });
    if (!res.ok) throw await failure(res);
    return parseShares(await res.json());
}

async function saveShares(id: string, shares: Share[], expectedSharesRevision?: string): Promise<AutomationShares> {
    // A person or group that no longer exists would make the server refuse
    // the whole list (share_user_unknown), so every later change would fail.
    const body = shares
        .filter(s => !s.missing)
        .map(s => ({ principalType: s.principalType, principalId: s.principalId, role: s.role }));
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/shares`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shares: body, expectedSharesRevision }),
    });
    if (!res.ok) throw await failure(res);
    return parseShares(await res.json());
}

export interface TransferResult {
    /** The automation as the caller now sees it (the old owner is an editor). */
    automation: Record<string, unknown> | null;
    /** English sentences of what did not go through (e.g. the event trigger). */
    warnings: string[];
}

type Handover = { userId: string; revision?: string; expectedRevision: string };

async function transferOwner(id: string, { userId, revision, expectedRevision }: Handover): Promise<TransferResult> {
    const res = await apiFetch('POST /api/automation/{id}/transfer-owner', {
        params: { id }, body: { userId, expectedSharesRevision: revision, expectedRevision },
    });
    if (!res.ok) throw await failure(res);
    const body = obj(await res.json().catch(() => null));
    const automation = obj(body.automation);
    const warnings = (Array.isArray(body.warnings) ? body.warnings : [])
        .map(w => str(obj(w).message) || str(w))
        .filter(Boolean);
    return { automation: Object.keys(automation).length ? automation : null, warnings };
}

export function useAutomationShares(id: string | null | undefined, { enabled = true }: { enabled?: boolean } = {}) {
    return useQuery({
        queryKey: automationPeopleKeys.shares(id || ''),
        queryFn: ({ signal }) => fetchShares(id as string, signal),
        enabled: !!id && enabled,
        staleTime: 30_000,
        retry: false,
    });
}

function useGrantChanges(id: string) {
    const qc = useQueryClient();
    const queryKey = automationPeopleKeys.shares(id);
    return {
        onMutate: () => qc.cancelQueries({ queryKey }),
        onError: (error: PeopleRequestError) => {
            if ([403, 404, 409].includes(error.status)) void qc.invalidateQueries({ queryKey });
            if (error.status === 409) void qc.invalidateQueries({ queryKey: ['automation-ownership', 'check', id] });
        },
    };
}

export function useSaveShares(id: string) {
    const qc = useQueryClient();
    return useMutation<AutomationShares, PeopleRequestError, { shares: Share[]; revision?: string }>({
        ...useGrantChanges(id),
        mutationFn: ({ shares, revision }) => saveShares(id, shares, revision),
        onSuccess: (data) => { qc.setQueryData(automationPeopleKeys.shares(id), data); },
    });
}

export function useTransferOwner(id: string, onDone: (result: TransferResult) => void) {
    const qc = useQueryClient();
    return useMutation<TransferResult, PeopleRequestError, Handover>({
        ...useGrantChanges(id),
        mutationFn: changes => transferOwner(id, changes),
        onSuccess: (result) => {
            void qc.invalidateQueries({ queryKey: ['automation-ownership'] });
            void qc.invalidateQueries({ queryKey: automationPeopleKeys.shares(id) });
            onDone(result);
        },
    });
}

// ── People and groups to pick from ─────────────────────────────────────────
//
// Only the automation's own directory is authoritative. Names are filtered
// locally for up to 500 people. Larger organisations search all eligible
// accounts on the server, without fetching one page per letter typed.

function toUser(v: unknown): Principal | null {
    const o = obj(v);
    const id = str(o.id ?? o.userId);
    if (!id) return null;
    const name = str(o.name) || str(o.displayName) || str(o.username) || str(o.email) || id;
    const email = str(o.email);
    return { type: 'user', id, name, detail: email && email !== name ? email : null, memberCount: null };
}

function toGroup(v: unknown): Principal | null {
    const o = obj(v);
    const id = str(o.id ?? o.groupId);
    if (!id) return null;
    const members = Array.isArray(o.members) ? o.members.length : (Array.isArray(o.userIds) ? o.userIds.length : null);
    return { type: 'group', id, name: str(o.name) || id, detail: null, memberCount: count(o.memberCount) ?? members };
}

/** Normalise a directory body: `{ users, groups }`. Exported for the test. */
function parseDirectory(body: unknown): Principal[] {
    const raw = obj(body);
    const users = (Array.isArray(raw.users) ? raw.users : []).map(toUser);
    const groups = (Array.isArray(raw.groups) ? raw.groups : []).map(toGroup);
    return [...groups, ...users].filter((p): p is Principal => !!p);
}

async function fetchDirectory(automationId: string, query: string, signal?: AbortSignal) {
    const suffix = query ? `?q=${encodeURIComponent(query)}` : '';
    const res = await authFetch(`${BASE}/${encodeURIComponent(automationId)}/principals${suffix}`, { signal });
    if (!res.ok) throw await failure(res);
    const body = obj(await res.json());
    if (!Array.isArray(body.users) || !Array.isArray(body.groups)) throw new PeopleRequestError(502, 'invalid_directory');
    return { rows: parseDirectory(body), more: body.moreUsers === true };
}

function useDirectoryPage(id: string, query: string, enabled: boolean) {
    return useQuery({
        queryKey: automationPeopleKeys.directory(id, query),
        queryFn: ({ signal }) => fetchDirectory(id, query, signal),
        enabled: enabled && !!id,
        staleTime: 60_000,
        retry: false,
    });
}

function directoryResults(first: Principal[] | undefined, term: string, matching?: Principal[]) {
    if (!first) return [];
    if (!term) return first;
    if (!matching) return [];
    return [...first.filter(p => p.type === 'group'), ...matching];
}

export function usePeopleDirectory(id: string | null | undefined, { enabled = true, query = '' }: { enabled?: boolean; query?: string } = {}) {
    const scope = id || '';
    const first = useDirectoryPage(scope, '', enabled);
    const term = first.data?.more ? query.trim().slice(0, 200) : '';
    const debounced = useDebouncedValue(term, 200);
    const filter = !!term && term === debounced;
    const search = useDirectoryPage(scope, filter ? term : '', enabled && filter);
    const isError = first.isError || (filter && search.isError);
    const data = useMemo(() => isError ? [] : directoryResults(first.data?.rows, term, filter ? search.data?.rows : undefined),
        [first.data, term, filter, search.data, isError]);
    const isLoading = term ? !filter || search.isLoading : first.isLoading;
    const retry = () => void (first.isError ? first : search).refetch();
    return { data, isLoading, isError, retry };
}

/** How many people and groups the picker lists at once, typed or not. */
const PRINCIPAL_LIST_LIMIT = 50;

/**
 * Case-insensitive match on name and detail, in directory order (groups first).
 * Pure. `more` says there were matches beyond the list, so the picker can ask
 * for a few more letters instead of leaving them unreachable.
 */
export function filterPrincipals(all: Principal[], query: string, exclude: Set<string> = new Set(), limit = PRINCIPAL_LIST_LIMIT): { hits: Principal[]; more: boolean } {
    const q = query.trim().toLowerCase();
    const matches = all
        .filter(p => !exclude.has(`${p.type}:${p.id}`))
        .filter(p => !q || p.name.toLowerCase().includes(q) || (p.detail || '').toLowerCase().includes(q));
    return { hits: matches.slice(0, limit), more: matches.length > limit };
}
