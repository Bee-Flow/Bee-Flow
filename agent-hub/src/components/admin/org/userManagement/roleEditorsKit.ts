// Test kit of the user and group role editors: a fetch stub that answers the
// role catalogue, who holds additional roles and the writes, and records them.

import { vi } from 'vitest';

const CATALOG = {
    roles: [
        { id: 'org_admin', permissions: ['org_admin'], custom: false },
        { id: 'member', permissions: ['use_notebooks'], custom: false },
        { id: 'role_a', permissions: ['use_notebooks'], custom: true, label: 'Reviewer' },
        { id: 'role_b', permissions: ['use_forms'], custom: true, label: 'Archivist' },
    ],
    editablePermissions: [],
    customGrantable: [],
    limits: { customRoles: 50, extraRoles: 20 },
};

const ASSIGNMENTS = { orgId: 'o1', users: { u1: ['role_a'] }, groups: { g1: ['role_a'] }, byRole: {} };

interface RecordedCall { method: string; path: string; body: Record<string, unknown> | null }

/** Stub the global fetch. `refuse` makes the write to that path answer 400 with the given code. */
export function stubRoleServer(refuse?: { path: string; code: string }) {
    const calls: RecordedCall[] = [];
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
        const path = String(input).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
        const method = init?.method || 'GET';
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
        if (method !== 'GET') calls.push({ method, path, body });
        if (refuse && path === refuse.path) return answer({ error: 'Refused by the server', code: refuse.code }, 400);
        if (path === '/auth/org-roles') return answer(CATALOG);
        if (path === '/auth/org-roles/assignments') return answer(ASSIGNMENTS);
        return answer({ success: true, user: { id: 'new1' }, roleIds: [], added: [], removed: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    return calls;
}
