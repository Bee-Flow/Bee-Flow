// @typecheck
// What the automation CRUD routes share with the route groups split out of
// them (routes/automation/folders.js, forms.js, importExport.js): the caller's
// organisation, the knowledge-base findings, the ONE access answer and the
// schema helper. Lives below crud.js so the groups never import their parent.

// The caller's organisation, or null on a personal / single-user install.
// Used by the folder routes (folders are org-wide) and by both create routes,
// which stamp automations.organization_id — hence defined up here, above every
// handler that reads it, rather than beside the folder block it started in.
//
// ASYNC, and fresh from `users`, because this used to be
// `req.session.user.organizationId`: only two of the login shapes frozen by
// auth/sessionShapes.contract.test.js ever write that, so every returning
// member looked org-less. An automation created that way was stamped NULL, its
// datatable usage index was written against no org (the INSERT's WHERE EXISTS
// matched nothing) and its folders landed in the shared no-org bucket.
const { resolveDatatablePrincipal } = require('../../auth/datatableAccess');
const log = require('../../telemetry/log');
const { isCoworkOwned } = require('../../stores/automationStore/personFacing.mts');
const orgOf = async (req) => (await resolveDatatablePrincipal(req)).orgId;

// The helpers save, activate and publish share live in automation/ so the
// go-live cores (automation/goLive.js) use the same ones — see
// automation/liveSideEffects.js for what each does and why it is best-effort.
const liveSideEffects = require('../../automation/liveSideEffects');

/**
 * Knowledge-base findings for a definition, at a stage, for this request: the
 * live access follows the automation's organisation. For drafts see
 * automation/liveSideEffects.kbFindingsFor.
 * @param {string} userId
 * @param {string} stage
 * @param {string | null} [orgId]
 */
async function kbFindingsFor(definition, /** @type {import('express').Request} */ req, userId, stage, orgId) {
    return liveSideEffects.kbFindingsFor(definition, { orgId: orgId === undefined ? async () => await orgOf(req) : orgId, userId, stage });
}

/**
 * Which models of the owner can read an image, for a definition with `images`
 * (automation/imageModelsFact.mts); null when no step has images. The
 * organisation is the caller's (orgOf), asked only when there are images.
 * @param {string} userId
 */
async function imageModelsOf(definition, /** @type {import('express').Request} */ req, userId) {
    const { imageModelsFor, imageStepTypes } = require('../../automation/imageModelsFact.mts');
    if (!imageStepTypes(definition).size) return null;
    return imageModelsFor(definition, { userId, orgId: await orgOf(req) });
}

const automationStore = require('../../stores/automationStore');
// Handoff 5, sharing and roles: one answer to "may this caller do that with
// this automation" (automation/access.js). Owner first and free; org admins with
// manage_automations and people/groups the automation is shared with after.
const { makeAutomationAccess } = require('../../automation/access');
const automationAccess = makeAutomationAccess({ store: automationStore });

// ── What a caller may send ──────────────────────────────────────────
// (the schemas themselves live with the routes that read them)
const { worded } = require('../../core/http/schemaParts');

/**
 * `managed: null | {solutionId, solutionName, stage, releaseSeq, devRef}` for
 * an automation of a Solution stage (design 5.3); the builder shows it read-only
 * and the client never derives it. The cached stage lookup answers the common
 * case without a query. A failed read is null: it labels the builder, it
 * decides nothing (the store refuses a managed write itself, 409 managed_part,
 * which reaches the terminal handler because these routes do not catch it).
 * @param {{ id: string, projectId?: string | null } | null} a
 */
async function managedOf(a) {
    if (!a || !a.projectId) return null;
    try {
        if (!await require('../../stores/managedPartsDefault').managedInfo(a.projectId)) return null;
        return await require('../../stores/solutionStageStore')
            .managedPayloadFor({ projectId: a.projectId, kind: 'automation', entityId: a.id });
    } catch (e) {
        log.warn(`[automation] managed lookup failed for ${a.id}: ${/** @type {Error} */ (e).message}`);
        return null;
    }
}

/**
 * The 404 GET /:id answers on the steps Cowork made for one of its items, or
 * null for any other automation. Cowork and Automations are separate for the
 * person: Studio opens no builder on those steps, and their owner is told which
 * item holds them (`details.coworkItemId`); anyone else learns nothing more.
 * @param {{ coworkScheduleId?: string | null }} a
 * @param {{ role: string | null }} access
 */
function coworkOwnedAnswer(a, access) {
    if (!isCoworkOwned(a)) return null;
    return {
        error: 'These are the steps of a Cowork task. Open the task to see or change them.',
        code: 'automation_cowork_owned',
        ...(access.role === 'owner' ? { details: { coworkItemId: a.coworkScheduleId } } : {}),
    };
}

module.exports = { orgOf, kbFindingsFor, imageModelsOf, automationAccess, worded, managedOf, coworkOwnedAnswer };

/**
 * One automation as the store hands it out (what getAutomation resolves with).
 * @typedef {NonNullable<Awaited<ReturnType<typeof import('../../stores/automationStore').getAutomation>>>} LoadedAutomation
 */

/**
 * What makeGuardedLoad's `load` answers with: the row and the caller's access,
 * or null once the 404 / 403 has been sent.
 * @typedef {(req: import('express').Request, res: import('express').Response, need: string) =>
 *   Promise<{ a: LoadedAutomation, acc: { role: string|null, via: string|null } } | null>} GuardedLoad
 */
