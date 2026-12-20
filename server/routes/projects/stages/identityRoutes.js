// @typecheck strict
'use strict';

const express = require('express');
const { validate } = require('../../../core/http/validate');
const { z, bodyOf, closedObject } = require('../../../core/http/schemaParts');
const { HttpError, notFound } = require('../../../core/http/errors');
const { gate, authMw } = require('./stageRoutes');
const { rightsOf } = require('../../../shared/stagePrincipal.mts');

const revision = z.number().int().positive();
const id = z.string().trim().min(1).max(128);
const Permissions = bodyOf({
    settingsVersion: revision,
    policy: closedObject({
        enabled: z.boolean(), allowHttp: z.boolean(), allowWebhooks: z.boolean(),
        connectionIds: z.array(id).max(50),
    }, 'Stage permissions').nullable(),
}, 'Changing the execution identity');
const HandOver = bodyOf({
    nextOwner: id,
    ownerId: id,
    versions: z.record(id, revision).refine(rows => Object.keys(rows).length <= 2, 'Expected UAT and Production versions.'),
}, 'Transferring administrative ownership');

/** @typedef {import('./stageRoutes').StageDeps} StageDeps
 * @param {import('express').Request} req
 */
function verifiedStage(req) {
    const ctx = req.stageCtx;
    if (!ctx?.isOrgAdmin || !ctx.dev.ownerId || !ctx.stage?.organizationId ||
        ctx.stage.organizationId !== ctx.dev.organizationId || ctx.stage.solutionId !== ctx.dev.id) throw notFound();
    return {
        projectId: ctx.stage.projectId, ownerId: ctx.dev.ownerId, organizationId: String(ctx.stage.organizationId),
        actorId: ctx.userId, solutionId: ctx.dev.id, stage: ctx.stage,
    };
}

/** @param {StageDeps} d @param {ReturnType<typeof verifiedStage>} ctx
 * @param {import('zod').infer<typeof HandOver>} body
 */
async function transfer(d, ctx, body) {
    const { solutionId, organizationId, ownerId, actorId } = ctx;
    const { ownerId: reviewedOwner, nextOwner, versions } = body;
    if (ownerId !== reviewedOwner) throw new HttpError(409, 'settings_stale', 'The owner changed. Reload the settings.');
    for (const stage of await d.stageStore.listStages(solutionId)) {
        if (stage.settingsVersion !== versions[stage.projectId]) {
            throw new HttpError(409, 'settings_stale', 'The stage settings changed. Review them again.');
        }
        // A transfer cannot turn the new owner into the only approver.
        if (stage.requiresApproval) {
            await d.approvalGate.validatePolicy(stage.approvalPolicy, { orgId: organizationId, ownerId: nextOwner }, {});
        }
    }
    await d.stageStore.transferController({ solutionId, organizationId, actorId, ownerId, nextOwner, versions });
}

/** @param {StageDeps} d */
function makeIdentityRouter(d) {
    const router = express.Router({ mergeParams: true });
    // No fallback to a stage role. Even a Solution owner must be an
    // administrator of this organisation to change the execution identity.
    const admin = authMw(d, { orgAdmin: true });
    const paid = gate(d, 'blueprint_packaging');
    router.get('/:id/stages/:stage/identity', paid, admin, async (req, res) => {
        const { projectId, organizationId, ownerId, stage } = verifiedStage(req);
        const options = await d.stageStore.identityOptions(projectId, organizationId);
        res.setHeader('Cache-Control', 'private, no-store');
        res.json({ ...options, ownerId, settingsVersion: stage.settingsVersion, policy: rightsOf(stage.identityPolicy) });
    });
    router.put('/:id/stages/:stage/identity', paid, admin, validate({ body: Permissions }), async (req, res) => {
        const { stage, ...change } = verifiedStage(req);
        const { settingsVersion, policy } = req.body;
        const saved = await d.stageStore.configureIdentity({ ...change, settingsVersion }, policy);
        res.json({ settingsVersion: saved.settingsVersion, policy: rightsOf(saved.identityPolicy) });
    });
    router.post('/:id/stages/:stage/identity/transfer', paid, admin, validate({ body: HandOver }), async (req, res) => {
        await transfer(d, verifiedStage(req), req.body);
        res.json({ transferred: true });
    });
    return router;
}

module.exports = { makeIdentityRouter };
