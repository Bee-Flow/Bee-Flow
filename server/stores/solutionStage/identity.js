// @typecheck strict
'use strict';

const { randomUUID } = require('node:crypto');
const { principalFor, rightsOf, isBoundPrincipal, isStagePrincipal } = require('../../shared/stagePrincipal.mts');
const { storeError } = require('../lib/storeError');
const { stageLockSql, mapStage } = require('./stages');
const { busyRow, busyError } = require('./deploymentModel');

/**
 * @typedef {import('./deploymentModel').Queryable} Queryable
 * @typedef {import('./deploymentModel').StageDb} StageDb
 * @typedef {import('../../shared/stagePrincipal.mts').StageRights} Rights
 * @typedef {{projectId:string, organizationId:string, actorId:string, ownerId:string, settingsVersion:number}} Change
 *
 * Only credentials already shared across THIS organisation. An administrator
 * cannot lend a person's credentials to an identity. Expiry and revocation
 * are also checked at request dispatch by the ordinary connection store.
 * @param {Queryable} db @param {string} orgId
 */
async function organizationConnections(db, orgId) {
    const { rows } = await db.query(
        `SELECT c.id, c.label FROM integration_connections c
          WHERE c.org_id = $1 AND c.provider = 'http' AND c.status = 'active'
            AND EXISTS (SELECT 1 FROM connection_grants g
                         WHERE g.connection_id = c.id AND g.org_id = c.org_id AND g.grantee_type = 'org'
                           AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > NOW())
                           AND g.resource_type IS NULL AND g.resource_id IS NULL)
          ORDER BY c.label, c.id`, [orgId]);
    return rows.map(({ id, label }) => ({ id: String(id), label: String(label || id) }));
}

/** @param {Queryable} client @param {string} projectId */
async function requireIdle(client, projectId) {
    await client.query(stageLockSql, [projectId]);
    const busy = await busyRow(client, projectId);
    if (busy) throw busyError(busy);
}

const stale = () => storeError(409, 'settings_stale', 'The stage or its owner changed. Reload the settings.');

/** @param {Queryable} client @param {Change} change */
async function lockIdentity(client, change) {
    const { projectId, ownerId, organizationId } = change;
    await requireIdle(client, projectId);
    const { rows } = await client.query(
        `SELECT s.* FROM solution_stages s JOIN projects p ON p.id = s.project_id
          JOIN projects dev ON dev.id = s.solution_id
         WHERE s.project_id = $1 AND s.organization_id = $2 AND p.organization_id = $2 AND dev.organization_id = $2
           AND p.stage_of = dev.id AND p.stage = s.stage AND dev.owner_id = $3 AND p.owner_id = dev.owner_id
           AND s.settings_version = $4 FOR UPDATE OF s, p, dev`, [projectId, organizationId, ownerId, change.settingsVersion]);
    if (!rows.length) throw stale();
    return rows[0];
}

/** @param {Queryable} client @param {string} projectId */
async function unopened(client, projectId) {
    const { rows } = await client.query(`
        SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM solution_deployments WHERE stage_project_id = $1)
          AND NOT EXISTS (SELECT 1 FROM project_solution_entities WHERE project_id = $1)
          AND NOT EXISTS (SELECT 1 FROM automations WHERE project_id = $1)`, [projectId]);
    return !!rows.length;
}

/**
 * Audit in the same transaction. Failure to record the change leaves
 * every permission and administrative role intact.
 * @param {Queryable} client @param {Change} change @param {string} action
 * @param {Record<string, unknown>} details
 */
async function record(client, change, action, details) {
    await client.query(`INSERT INTO project_activity (id, project_id, actor_id, action, details)
        VALUES ($1, $2, $3, $4, $5::jsonb)`, [randomUUID(), change.projectId, change.actorId, action, JSON.stringify(details)]);
}

/** @param {Queryable} client @param {Change} change @param {Rights | null} rights */
async function changeIdentity(client, change, rights) {
    const original = await lockIdentity(client, change);
    if ((!original.identity_policy || !rights) && (original.current_release_id || !await unopened(client, change.projectId))) {
        throw storeError(409, 'stage_identity_locked', 'Choose the identity before the first deployment.');
    }
    const policy = rightsOf(rights);
    if (rights !== null && !policy) throw storeError(400, 'stage_identity_invalid', 'Check the permissions.');
    if (policy?.connectionIds.length) {
        const choices = await organizationConnections(client, change.organizationId);
        if (!policy.connectionIds.every(id => choices.some(c => c.id === id))) {
            throw storeError(409, 'stage_connection_unavailable', 'Select active connections shared with this organisation.');
        }
    }
    const userId = policy ? principalFor(change.projectId) : change.ownerId;
    const updated = await client.query(`
        UPDATE solution_stages SET run_as_user_id = $2, identity_policy = $3, identity_controller_id = $4,
               settings_version = settings_version + 1, updated_at = NOW()
         WHERE project_id = $1 RETURNING *`, [change.projectId, userId, policy, policy ? change.ownerId : null]);
    await record(client, change, 'stage_identity_updated', { previous: original.identity_policy, permissions: policy });
    return mapStage(updated.rows[0]);
}

/** A prospective controller must already edit Dev and every stage by
 * direct grant. Their account is checked again inside the transfer.
 * @param {Queryable} db @param {string[]} projects @param {string} organizationId
 * @param {string | null} [candidate]
 */
async function editors(db, projects, organizationId, candidate = null) {
    const { rows } = await db.query(
        `SELECT u.id, COALESCE(NULLIF(u."displayName", ''), u.username) AS name
           FROM users u WHERE u."organizationId" = $1 AND COALESCE(u.status, 'active') = 'active'
            AND ($3::text IS NULL OR u.id = $3)
            AND (SELECT COUNT(DISTINCT g.project_id) FROM project_shares g
                 WHERE g.shared_with_id = u.id AND g.shared_with_type = 'user' AND g.permission = 'editor'
                   AND g.project_id = ANY($2::text[])) = cardinality($2::text[])
          ORDER BY u.id${candidate ? ' FOR UPDATE OF u' : ''}`, [organizationId, projects, candidate]);
    return rows.map(({ id, name }) => ({ id: String(id), name: String(name || id) }));
}

/**
 * A service identity separates the stage's administrator from its work.
 * Transfer administrative ownership across Dev and all stages together.
 * The deployment lock, policy version and direct editor grants are fenced
 * again here after the caller checked the new approval policy.
 * @param {Queryable} client
 * @param {{solutionId:string, organizationId:string, actorId:string, ownerId:string, nextOwner:string,
 *          versions:Record<string,number>}} change
 */
async function transfer(client, change) {
    const { solutionId, organizationId, actorId, ownerId, nextOwner, versions } = change;
    const ids = Object.keys(versions).sort();
    if (!ids.length || ownerId === nextOwner) throw stale();
    for (const id of ids) await requireIdle(client, id);
    const projects = [solutionId, ...ids];
    const owned = await client.query(`SELECT id FROM projects WHERE id = ANY($1::text[]) AND owner_id = $2
        AND organization_id = $3 AND (id = $4 OR stage_of = $4) ORDER BY id FOR UPDATE`,
    [projects, ownerId, organizationId, solutionId]);
    if (owned.rows.length !== projects.length) throw stale();
    const { rows } = await client.query('SELECT * FROM solution_stages WHERE solution_id = $1 FOR UPDATE', [solutionId]);
    if (rows.length !== ids.length) throw stale();
    for (const row of rows) {
        if (row.organization_id !== organizationId || row.identity_controller_id !== ownerId ||
            !isBoundPrincipal(mapStage(row)) || versions[row.project_id] !== row.settings_version) throw stale();
    }
    await client.query(`SELECT id FROM project_shares WHERE project_id = ANY($1::text[]) AND shared_with_type = 'user'
        AND shared_with_id = $2 FOR UPDATE`, [projects, nextOwner]);
    if (!(await editors(client, projects, organizationId, nextOwner)).length) {
        throw storeError(409, 'stage_editor_required', 'Choose an active editor of the Solution and all its stages.');
    }
    await client.query(`UPDATE projects SET owner_id = $2, version = COALESCE(version, 0) + 1,
        updated_at = NOW() WHERE id = ANY($1::text[])`, [projects, nextOwner]);
    await client.query(`DELETE FROM project_shares WHERE project_id = ANY($1::text[]) AND shared_with_type = 'user'
        AND shared_with_id IN ($2, $3)`, [projects, ownerId, nextOwner]);
    await client.query(`UPDATE solution_stages SET identity_controller_id = $2, settings_version = settings_version + 1,
        updated_at = NOW() WHERE solution_id = $1`, [solutionId, nextOwner]);
    for (const projectId of projects) {
        await record(client, { ...change, projectId, actorId, settingsVersion: versions[projectId] },
            'solution_controller_changed', { previousOwner: ownerId, nextOwner });
    }
}

/**
 * Resolve both execution grants and notifications through the deployed part
 * and its stage. A detached project or copied identifier grants nothing.
 * @typedef {{id?:string, projectId?:string|null, userId?:string, organizationId?:string|null}} Automation
 * @param {Automation} automation
 */
function bindingKeys(automation) {
    const { id, userId, projectId, organizationId } = automation;
    if (!id || !projectId || !organizationId || userId !== principalFor(projectId)) return null;
    return [projectId, organizationId, userId, id];
}

const boundPart = `FROM solution_stages s
          JOIN projects p ON p.id = s.project_id AND p.stage_of = s.solution_id AND p.stage = s.stage
          JOIN automations a ON a.project_id = p.id AND a.user_id = s.run_as_user_id
          JOIN project_solution_entities e ON e.project_id = p.id AND e.entity_id = a.id AND e.kind = 'automation'
         WHERE s.project_id = $1 AND s.organization_id = $2 AND s.run_as_user_id = $3 AND a.id = $4
            AND a.organization_id = s.organization_id AND p.organization_id = s.organization_id
            AND p.owner_id = s.identity_controller_id AND e.retired_at IS NULL
            AND s.current_release_id IS NOT NULL AND NOT a.is_draft AND a.deleted_at IS NULL
            AND a.kind = 'automation' AND a.live_version IS NOT NULL`;

/** @param {Queryable} db @param {Automation} automation */
async function principalGrant(db, automation) {
    const keys = bindingKeys(automation);
    if (!keys) return null;
    const { rows } = await db.query(`SELECT s.identity_policy ${boundPart} AND s.enabled AND a.is_active`, keys);
    return rightsOf(rows[0]?.identity_policy);
}

/**
 * A failure can itself pause the schedule. Still notify the administrator
 * of that deployed part. This lookup grants no access to the run.
 * @param {Queryable} db @param {Automation} automation
 * @returns {Promise<import('../../core/automationModel/stageNotice.mts').StageTarget|null>}
 */
async function notificationTarget(db, automation) {
    const keys = bindingKeys(automation);
    if (!keys) return null;
    const { rows } = await db.query(
        `SELECT s.identity_controller_id, s.identity_policy, s.solution_id, s.stage ${boundPart}
            AND EXISTS (SELECT 1 FROM projects dev WHERE dev.id = s.solution_id
                         AND dev.organization_id = s.organization_id AND dev.owner_id = s.identity_controller_id)
            AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.identity_controller_id
                         AND u."organizationId" = s.organization_id AND u.status = 'active')`, keys);
    const row = rows[0];
    if (!rightsOf(row?.identity_policy) || !row.identity_controller_id || isStagePrincipal(row.identity_controller_id)) return null;
    return { controllerId: row.identity_controller_id, solutionId: row.solution_id, stage: row.stage };
}

/** @param {StageDb} db @param {{ready:() => Promise<unknown>}} ctx */
function makeStageIdentities(db, { ready }) {
    return {
        /** @param {Change} change @param {Rights|null} rights */
        async configureIdentity(change, rights) {
            await ready();
            return db.tx(client => changeIdentity(client, change, rights));
        },
        /** @param {Parameters<typeof transfer>[1]} change */
        async transferController(change) {
            await ready();
            return db.tx(client => transfer(client, change));
        },
        /** @param {Parameters<typeof principalGrant>[1]} automation */
        async principalGrantFor(automation) {
            await ready();
            return principalGrant(db, automation);
        },
        /** @param {Automation} automation */
        async notificationTargetFor(automation) {
            await ready();
            return notificationTarget(db, automation);
        },
        /** @param {string} orgId */
        async principalConnections(orgId) {
            await ready();
            return organizationConnections(db, orgId);
        },
        /** @param {string} projectId @param {string} orgId */
        async identityOptions(projectId, orgId) {
            await ready();
            const { rows } = await db.query(`SELECT s.* FROM solution_stages s WHERE s.organization_id = $2
                AND s.solution_id = (SELECT solution_id FROM solution_stages WHERE project_id = $1 AND organization_id = $2)
                ORDER BY s.project_id`, [projectId, orgId]);
            const stage = rows.find(row => row.project_id === projectId);
            if (!stage) throw stale();
            const canTransfer = rows.every(row => isBoundPrincipal(mapStage(row)));
            return {
                selectable: !stage.current_release_id && await unopened(db, projectId),
                connections: await organizationConnections(db, orgId),
                controllers: canTransfer ? await editors(db, [stage.solution_id, ...rows.map(r => r.project_id)], orgId) : [],
                canTransfer, versions: Object.fromEntries(rows.map(row => [row.project_id, row.settings_version])),
            };
        },
    };
}

module.exports = { makeStageIdentities };
