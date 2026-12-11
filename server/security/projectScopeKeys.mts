/**
 * The stored key of a project that already had content before keys were stored.
 *
 * A project's key was derived from the organisation's root key (auth/projectEscrow.js). Everything sealed under it
 * carries no key id. So that none of it has to be converted, the derived key itself becomes the project's stored
 * key, version 1 (`p:<projectId>:1`), wrapped under the same root key: what was sealed before stays readable, and a
 * value without a key id means version 1. The organisation is the project's own (`projects.organization_id`), never
 * the asker's.
 *
 * Such a key keeps the server able to open it (escrow on), on every tier: that is how these projects work today, so
 * nobody notices a change. A zero-knowledge organisation sees the switch and can turn it off per project.
 *
 * Two ways in, both idempotent: `migrateDerivedProjectKeys` once at boot (migrations/project-scope-keys-2026-12.js)
 * for every project of an organisation that already has a root key, and `ensureProjectScopeKey` on first use for a
 * project that has none yet.
 */

import { sealEscrow } from './scopeEscrow.mts';
import { scopeKid, type ScopeKeyDeps } from './scopeKeyCore.mts';
import type { ScopeKeyRow } from '../stores/scopeKeyStore.mts';

/** `escrow_enabled_by` of a key that was stored from the derivation, not switched on by a person. */
export const DERIVED_KEY_MARK = 'system:derived-project-key';

type Deps = Pick<ScopeKeyDeps, 'store' | 'rootKey' | 'resolveOrgId' | 'deriveProjectKey' | 'log'> & { rootKeyConfigPrefix: string };

async function storeDerivedKey(deps: Deps, projectId: string, organizationId: string): Promise<void> {
    const orgId = deps.resolveOrgId(organizationId);
    const rootKey = await deps.rootKey(orgId);
    try {
        const scopeKey = deps.deriveProjectKey(rootKey, orgId, projectId);
        const kid = scopeKid('p', projectId, 1);
        const escrowWrap = sealEscrow({ rootKey, orgId, kid, scopeKey });
        scopeKey.fill(0);
        // Set-if-absent: a project that got a key in the meantime keeps it.
        await deps.store.insertKey({ kid, scopeType: 'p', scopeId: projectId, version: 1, orgId, escrowWrap, escrowEnabledBy: DERIVED_KEY_MARK });
    } finally {
        rootKey.fill(0);
    }
}

/** The active key row of a project, storing the derived key first when the project has no key at all. Null for an unknown project. */
export async function ensureProjectScopeKey(deps: Deps, projectId: string): Promise<ScopeKeyRow | null> {
    const versions = await deps.store.versionsOf('p', projectId);
    if (versions.length === 0) {
        const project = await deps.store.projectOrg(projectId);
        if (!project) return null;
        await storeDerivedKey(deps, projectId, project.organizationId);
    }
    return deps.store.activeKey('p', projectId);
}

export interface ProjectKeyMigration { stored: number; failed: number }

/**
 * Store the derived key of every project that has none, for organisations that already have a root key (an
 * organisation without one has sealed nothing; its projects get their key on first use). A project that fails is
 * counted and the rest goes on; one warning per organisation, without key material.
 */
export async function migrateDerivedProjectKeys(deps: Deps, { batch = 200 }: { batch?: number } = {}): Promise<ProjectKeyMigration> {
    const out: ProjectKeyMigration = { stored: 0, failed: 0 };
    const failedOrgs = new Set<string>();
    const sentinel = deps.resolveOrgId(null);
    let afterId = '';
    for (;;) {
        const page = await deps.store.projectsWithoutKey(afterId, batch, sentinel, deps.rootKeyConfigPrefix);
        if (page.length === 0) return out;
        for (const project of page) {
            afterId = project.id;
            const orgId = deps.resolveOrgId(project.organizationId);
            if (failedOrgs.has(orgId)) {
                out.failed += 1;
                continue;
            }
            try {
                await storeDerivedKey(deps, project.id, project.organizationId);
                out.stored += 1;
            } catch (err) {
                out.failed += 1;
                failedOrgs.add(orgId);
                deps.log.warn(`[ScopeKeys] the project keys of organisation ${orgId} could not be stored: ${(err as Error).message}`);
            }
        }
    }
}
