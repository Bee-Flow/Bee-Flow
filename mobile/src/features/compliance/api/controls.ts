import { api } from '@/core/api/client';
import { field, pick } from '@/core/api/contract';

import { COMPLIANCE } from '../model/paths';

const path = `${COMPLIANCE}/controls`;

export interface ControlChange {
    revision: string;
    enabled: boolean;
    frameworks?: Record<string, boolean>;
}

function readFramework(raw: unknown) {
    const id = pick(raw, 'id');
    const active = pick(raw, 'active');
    const enabled = pick(raw, 'enabled');
    const locked = pick(raw, 'locked');
    if (typeof id !== 'string' || !id || typeof active !== 'boolean' || typeof enabled !== 'boolean') {
        throw new Error('Invalid framework settings');
    }
    const saved = pick(raw, 'savedEnabled');
    const draft = pick(raw, 'draftEnabled');
    return {
        id,
        regulation: field.strOrNull(pick(raw, 'regulation')),
        active, enabled,
        locked: locked === null ? null : locked === 'not_granted' ? 'not_granted' : 'ceiling',
        saved: typeof saved === 'boolean' ? saved : undefined,
        draft: typeof draft === 'boolean' ? draft : undefined,
    };
}

/** Refuse a stale account, an incomplete status or a missing edit token. */
export function readControls(raw: unknown, orgId: string) {
    const organizationId = pick(raw, 'organizationId');
    const enabled = pick(raw, 'enabled');
    const revision = pick(raw, 'revision');
    const frameworks = pick(raw, 'frameworks');
    if (!orgId || organizationId !== orgId || typeof enabled !== 'boolean' || typeof revision !== 'string'
        || !/^[a-f0-9]{64}$/.test(revision) || !Array.isArray(frameworks)) {
        throw new Error('Could not verify organisation settings');
    }
    return {
        organizationId, enabled, revision,
        canManage: pick(raw, 'canManage') === true,
        canPublishSecurityTxt: pick(raw, 'canPublishSecurityTxt') === true,
        frameworks: frameworks.map(readFramework),
    };
}

export type ComplianceControls = ReturnType<typeof readControls>;

export const getControls = async (orgId: string, signal?: AbortSignal) =>
    readControls(await api.get<unknown>(path, { signal }), orgId);

export const saveControls = async ({ orgId, body }: { orgId: string; body: ControlChange }) =>
    readControls(await api.put<unknown>(path, body), orgId);
