/**
 * Organisation roles: the types and the small helpers stores/orgRoleStore.mts (role definitions) and
 * stores/orgRoleAssignments.mts (who holds which additional role) share. Import from orgRoleStore.mts.
 */

export type Row = Record<string, unknown>;
export type QueryResult = { rows: Row[]; rowCount?: number | null };
export type Client = { query: (sql: string, params?: unknown[]) => Promise<QueryResult> };
export type OrgRoleDb = {
    run: (sql: string, params?: unknown[]) => Promise<QueryResult>;
    withTransaction: <T>(fn: (client: Client) => Promise<T>) => Promise<T>;
};

export interface CustomRole {
    id: string;
    orgId: string;
    label: string;
    description: string;
    permissions: string[];
    copiedFrom: string | null;
    createdBy: string | null;
    createdAt: string | null;
    updatedAt: string | null;
}

export interface RoleAssignment {
    orgId: string;
    roleId: string;
    userId: string | null;
    groupId: string | null;
}

export interface RoleUsage {
    mainUsers: number;
    mainGroups: number;
    extraUsers: number;
    extraGroups: number;
    invitations: number;
}

export interface Named { id: string; name: string }

export type DeleteResult =
    | { deleted: true }
    | { blocked: { counts: RoleUsage; users: Named[]; groups: Named[] } };

export interface CreateRoleInput {
    orgId: string;
    label: string;
    description?: string;
    permissions: readonly string[];
    copiedFrom?: string | null;
    createdBy?: string | null;
}

export interface UpdateRolePatch { label?: string; description?: string; permissions?: readonly string[] }

/** Exactly one of `userId` / `groupId`. `by`: who assigns, for the record. */
export interface SubjectRolesInput {
    orgId: string;
    userId?: string | null;
    groupId?: string | null;
    roleIds: readonly string[];
    by?: string | null;
}

export type OrgRoleErrorCode = 'label_taken' | 'unknown_role' | 'subject_not_in_org' | 'invalid_subject' | 'invalid_label';

/** A refusal the caller can turn into a 4xx: `code` says which. */
export class OrgRoleStoreError extends Error {
    code: OrgRoleErrorCode;
    constructor(code: OrgRoleErrorCode, message: string) {
        super(message);
        this.name = 'OrgRoleStoreError';
        this.code = code;
    }
}

/** At most this many names come back with a blocked delete, per kind. */
export const BLOCKED_NAMES_MAX = 20;

const CUSTOM_ROLE_PREFIX = 'role_';
const UUID_CHARS = '0123456789abcdef-';

/**
 * A custom role id as the store writes it: `role_` and 36 characters of [0-9a-f-] (the CHECK on the table says the
 * same). Plain string operations: the id arrives from a request path.
 */
export function isCustomRoleId(id: unknown): id is string {
    if (typeof id !== 'string' || id.length !== CUSTOM_ROLE_PREFIX.length + 36 || !id.startsWith(CUSTOM_ROLE_PREFIX)) return false;
    for (const ch of id.slice(CUSTOM_ROLE_PREFIX.length)) if (!UUID_CHARS.includes(ch)) return false;
    return true;
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
export const strOrNull = (v: unknown): string | null => (v == null || v === '' ? null : String(v));
export const time = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));
export const num = (v: unknown): number => Number(v) || 0;

/** The distinct non-empty strings of `ids`, in their first order. */
export function roleIdList(ids: unknown): string[] {
    if (!Array.isArray(ids)) return [];
    const out: string[] = [];
    for (const id of ids) {
        const s = typeof id === 'string' ? id.trim() : '';
        if (s && !out.includes(s)) out.push(s);
    }
    return out;
}

/** The invitations table is created by its own store on first use; an install without it has no invitations. */
export async function hasInvitations(client: Client): Promise<boolean> {
    const { rows } = await client.query(`SELECT to_regclass('invitations') IS NOT NULL AS present`);
    return rows[0]?.present === true;
}

export async function pendingInvitations(client: Client, orgId: string, roleId: string): Promise<number> {
    if (!(await hasInvitations(client))) return 0;
    const { rows } = await client.query(
        `SELECT COUNT(*) AS n FROM invitations WHERE organization_id = $1 AND role = $2 AND status = 'pending' AND expires_at > NOW()`,
        [orgId, roleId]);
    return num(rows[0]?.n);
}
