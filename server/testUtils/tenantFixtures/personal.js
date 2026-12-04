// @typecheck strict
/**
 * Tenant-isolation fixtures: what a person of org B makes for their own work
 * (a connected drive folder, a skill, a reusable Step, a Cowork schedule, a
 * reminder, a notification, an icon pack). What a fixture is and how the
 * matrix drives it is in testUtils/tenantFixtures.js, which puts these in its
 * list. Each is the owner's, or shared inside org B only, so a member of org A
 * gets its 404 (or the 403 of a route that names what they may not do).
 */

'use strict';

const { present } = require('./helpers');

/** @type {import('../tenantFixtures').TenantFixture[]} */
const FIXTURES = [
    {
        // A drive folder user B of org B connected (routes/driveConnections.mts): found only for its owner in its own
        // organisation, so a member of org A gets the 404 of an unknown connection before any drive is asked.
        kind: 'driveConnection',
        mount: '/api/drive-connections',
        router: () => require('../../routes/driveConnections.mts').driveConnectionsRouter,
        create: async ({ orgId, userId, index }) => {
            const { driveConnectionStore, initDB } = require('../../stores/driveConnections.mts');
            await initDB();
            const result = await driveConnectionStore().create({
                id: `dc-matrix-${index}`, organizationId: orgId, userId, provider: 'nextcloud', kind: 'own', locationId: null,
                target: { path: '/Matrix', fileId: '1' }, label: 'Matrix', access: 'read', ncInstanceId: null,
            }, { maxPerUser: 0, maxPerOrg: 0 });
            return present('created' in result ? result.created : null, 'createDriveConnection').id;
        },
        routes: [
            'GET /api/drive-connections/:id', 'PATCH /api/drive-connections/:id', 'DELETE /api/drive-connections/:id',
            'GET /api/drive-connections/:id/items', 'GET /api/drive-connections/:id/file', 'GET /api/drive-connections/:id/preview',
            'POST /api/drive-connections/:id/working-copy',
        ],
        bodies: {
            'PATCH /api/drive-connections/:id': { label: 'A name that must not land here' },
            'POST /api/drive-connections/:id/working-copy': { item: '/matrix.pdf', create: true },
        },
        queries: {
            'GET /api/drive-connections/:id/file': 'item=%2Fmatrix.pdf',
            'GET /api/drive-connections/:id/preview': 'item=%2Fmatrix.docx&part=pdf',
        },
    },
    {
        // A skill of user B in org B (routes/skills): read and changed by its owner, or by org B when shared.
        kind: 'skill',
        mount: '/api/skills',
        router: () => require('../../routes/skills'),
        create: async ({ orgId, userId, index }) => {
            const skill = await require('../../stores/skillStore').createSkill({
                orgId, userId, name: `Skill ${index}`, description: 'matrix fixture', instructions: 'Answer briefly.',
                workflow: '', rules: '', examples: '', icon: '', isShared: false, dynamicActivation: false,
            });
            return present(skill, 'createSkill').id;
        },
        routes: [
            'GET /api/skills/:id', 'GET /api/skills/:id/test-runs', 'GET /api/skills/:id/usage', 'PUT /api/skills/:id',
            'POST /api/skills/:id/ai/improve', 'POST /api/skills/:id/examples/from-message', 'POST /api/skills/:id/test',
            'POST /api/skills/:id/copy', 'DELETE /api/skills/:id',
        ],
        bodies: {
            'POST /api/skills/:id/examples/from-message': { conversationId: 'c-matrix', messageIndex: 0 },
            'POST /api/skills/:id/test': { question: 'What must not be asked here?' },
        },
        orgAdminCaller: true,
    },
    {
        // A reusable Step (an automation of kind block) of user B in org B (routes/step.js).
        kind: 'step',
        mount: '/api/step',
        router: () => require('../../routes/step'),
        create: async ({ orgId, userId, index }) => {
            const step = await require('../../stores/automationStore').createStep({
                userId, organizationId: orgId, title: `Step ${index}`, description: '',
                definition: {
                    schemaVersion: 2, trigger: { id: 'trg', type: 'trigger', kind: 'layer_input', params: [] },
                    steps: [{ id: 'out', type: 'layer_output', fields: {} }], edges: [],
                },
            });
            return present(step, 'createStep').id;
        },
        routes: [
            'GET /api/step/:id', 'GET /api/step/:id/versions', 'PUT /api/step/:id', 'POST /api/step/:id/publish',
            'POST /api/step/:id/test', 'PUT /api/step/:id/expose', 'PUT /api/step/:id/sharing', 'DELETE /api/step/:id',
        ],
        bodies: {
            'PUT /api/step/:id': { title: 'A title that must not land here' },
            'PUT /api/step/:id/expose': { exposeAsTool: true },
            'PUT /api/step/:id/sharing': { isPublished: true, sharedGroups: [] },
        },
        orgAdminCaller: true,
    },
    {
        // A Cowork schedule of user B (routes/cowork.js): the owner's alone.
        kind: 'coworkSchedule',
        mount: '/api/cowork',
        router: () => require('../../routes/cowork'),
        create: async ({ userId, index, outsiderId }) => {
            const schedule = await require('../../stores/coworkStore').createSchedule({
                userId, title: `Schedule ${index}`, prompt: 'Summarise the week.', repeatInterval: 'daily',
                nextRunAt: new Date(Date.now() + 86_400_000).toISOString(),
            });
            const id = present(schedule, 'createSchedule').id;
            // The use case would refuse this (the caller is not a colleague of the owner), so the row goes in by SQL: a
            // share that names an outsider must still give the outsider nothing (stores/coworkShares.mts LIVE_SHARES).
            if (outsiderId) await require('../../db').run(`INSERT INTO cowork_shares (schedule_id, user_id, role, added_by) VALUES ($1, $2, 'approver', $3)`, [id, outsiderId, userId]);
            return id;
        },
        routes: [
            'GET /api/cowork/:id', 'GET /api/cowork/:id/runs', 'GET /api/cowork/:id/stats', 'PUT /api/cowork/:id',
            'POST /api/cowork/:id/run-now', 'POST /api/cowork/:id/stop', 'POST /api/cowork/:id/toggle', 'POST /api/cowork/:id/runs/:runId/review',
            'GET /api/cowork/:id/plan', 'PUT /api/cowork/:id/plan', 'POST /api/cowork/:id/plan/approve', 'DELETE /api/cowork/:id/plan',
            'POST /api/cowork/:id/plan/try', 'GET /api/cowork/:id/plan/try/:tryId', 'GET /api/cowork/:id/runs/:runId/trace',
            // Cowork fixing the wiring of a plan that is not approved: the owner's only (usecases/coworkPlanWiringRepair.mts).
            'POST /api/cowork/:id/plan/fix-wiring',
            'POST /api/cowork/:id/plan/make',
            'GET /api/cowork/:id/plan/independence', 'PUT /api/cowork/:id/plan/independence',
            'GET /api/cowork/:id/hand-over/colleagues', 'POST /api/cowork/:id/hand-over',
            'GET /api/cowork/:id/start', 'PUT /api/cowork/:id/start',
            'GET /api/cowork/:id/plan/trust', 'PUT /api/cowork/:id/plan/trust',
            'GET /api/cowork/:id/routine', 'GET /api/cowork/:id/plan/try/:tryId/compare',
            // Shared coworks: only the owner manages the shares, and only the owner and the people it is shared with
            // see it; a member of another organisation gets nothing (usecases/coworkShares.mts).
            'GET /api/cowork/:id/shares', 'PUT /api/cowork/:id/shares', 'GET /api/cowork/shared/:id',
            // Run receipts: the owner's only (usecases/coworkReceipts.mts).
            'GET /api/cowork/:id/receipts', 'GET /api/cowork/:id/runs/:runId/receipt',
            // What the task remembers from one run to the next, and clearing it: the owner's only (usecases/coworkMemory.mts).
            'GET /api/cowork/:id/memory', 'POST /api/cowork/:id/memory/clear', 'POST /api/cowork/:id/memory/restore',
            // Replaying a changed plan on the item's past runs: the owner's only (usecases/coworkReplay.mts).
            'POST /api/cowork/:id/plan/replay', 'GET /api/cowork/:id/plan/replay/:replayId',
            // Saving as a template: only the owner saves their item (usecases/coworkTemplates.mts).
            'POST /api/cowork/:id/save-as-template',
            'GET /api/cowork/:id/audit',
            'POST /api/cowork/:id/conversation',
            // The goal and its check: the owner's only (usecases/coworkGoals.mts).
            'GET /api/cowork/:id/goal', 'PUT /api/cowork/:id/goal', 'POST /api/cowork/:id/goal/check',
            'POST /api/cowork/:id/goal/approve', 'DELETE /api/cowork/:id/goal',
            // The desk the cowork is on: its owner's only (usecases/coworkDesks.mts).
            'GET /api/cowork/:id/desk',
            // What Cowork proposes to change in a plan, and "Undo": the owner's only (usecases/coworkProposals.mts).
            'GET /api/cowork/:id/proposals', 'POST /api/cowork/:id/proposals', 'POST /api/cowork/:id/proposals/:proposalId/approve',
            'POST /api/cowork/:id/proposals/:proposalId/dismiss', 'POST /api/cowork/:id/plan/restore',
            // Letting the AI work it out every run, and its Undo: the owner's only (usecases/coworkSetup.mts).
            'PUT /api/cowork/:id/setup',
            // The drafts a mail task left, and trying it with an example mail: the owner's only (usecases/coworkMailDrafts.mts, coworkMailDraftTry.mts).
            'GET /api/cowork/:id/mail-drafts', 'POST /api/cowork/:id/mail-drafts/try',
            'DELETE /api/cowork/:id',
        ],
        // The review and plan bodies are validated before the ownership check.
        bodies: {
            'POST /api/cowork/:id/runs/:runId/review': { action: 'not_needed' },
            'PUT /api/cowork/:id/plan': { automationId: 'an-automation-of-the-caller' },
            'POST /api/cowork/:id/plan/approve': { fingerprint: 'a'.repeat(64) },
            'PUT /api/cowork/:id/plan/independence': { level: 'asks_everything' },
            'POST /api/cowork/:id/hand-over': { toUserId: 'a-colleague' },
            'PUT /api/cowork/:id/start': { kind: 'webhook' },
            'PUT /api/cowork/:id/plan/trust': { stepId: 'send', recipient: '*', trusted: false },
            'PUT /api/cowork/:id/shares': { shares: [] },
            'PUT /api/cowork/:id/goal': { sentence: 'Every mail gets an answer within two working days', targetPercent: 95 },
            'POST /api/cowork/:id/goal/approve': { fingerprint: 'a'.repeat(64) },
            'POST /api/cowork/:id/conversation': { message: 'What does this task do?', view: 'overview', history: [] },
            'POST /api/cowork/:id/proposals': { instruction: 'Shorten the summary' },
            'POST /api/cowork/:id/proposals/:proposalId/approve': { fingerprint: 'a'.repeat(64) },
            'POST /api/cowork/:id/plan/restore': { version: 1 },
            'POST /api/cowork/:id/memory/restore': { ids: ['a-memory-of-the-owner'] },
            'PUT /api/cowork/:id/setup': { mode: 'ai' },
            'POST /api/cowork/:id/mail-drafts/try': { subject: 'A question', body: 'Is the invoice right?' },
        },
    },
    {
        // A reminder of user B (routes/reminders.js): the owner's alone.
        kind: 'reminder',
        mount: '/api/reminders',
        router: () => require('../../routes/reminders'),
        create: async ({ userId, index }) => {
            const reminder = await require('../../stores/reminderStore').createReminder({
                userId, title: `Reminder ${index}`, message: '', remindAt: new Date(Date.now() + 86_400_000).toISOString(), repeatInterval: null,
            });
            return present(reminder, 'createReminder').id;
        },
        routes: ['PUT /api/reminders/:id', 'POST /api/reminders/:id/complete', 'DELETE /api/reminders/:id'],
        bodies: { 'PUT /api/reminders/:id': { title: 'A title that must not land here' } },
    },
    {
        // A notification of user B (routes/notifications.js): the owner's alone.
        kind: 'notification',
        mount: '/api/notifications',
        router: () => require('../../routes/notifications'),
        create: async ({ userId, index }) => {
            const n = await require('../../stores/notificationStore').createNotification({ userId, taskId: undefined, title: `Notification ${index}` });
            return present(n, 'createNotification').id;
        },
        routes: ['POST /api/notifications/:id/read', 'DELETE /api/notifications/:id'],
    },
    {
        // An icon pack of user B (routes/icons.js): the owner's alone.
        kind: 'iconPack',
        mount: '/api/icons',
        router: () => require('../../routes/icons'),
        create: async ({ userId, index }) => {
            const pack = await require('../../stores/iconStore').createIconPack(userId, `Icons ${index}`, {});
            return present(pack, 'createIconPack').id;
        },
        routes: [
            'GET /api/icons/:id/export', 'PUT /api/icons/:id', 'PATCH /api/icons/:id/icons/:key', 'POST /api/icons/:id/activate',
            'POST /api/icons/:id/bulk-generate', 'DELETE /api/icons/:id',
        ],
        params: { key: 'home' },
    },
    {
        // An MCP access token of user B (routes/mcpTokens.js): switched and revoked under the caller's user id only.
        kind: 'mcpToken',
        mount: '/api/mcp-tokens',
        router: () => require('../../routes/mcpTokens'),
        create: async ({ orgId, userId, index }) => {
            const { record } = await require('../../auth/mcpAccess/tokenStore').createToken({
                userId, orgId, name: `Token ${index}`, scopes: { automations: { level: 'read' } }, ipAllowlist: null, expiresAt: null,
            });
            return /** @type {{ id: string }} */ (record).id;
        },
        routes: ['PATCH /api/mcp-tokens/:id', 'DELETE /api/mcp-tokens/:id'],
        bodies: { 'PATCH /api/mcp-tokens/:id': { enabled: false } },
    },
    {
        // A meeting-summary template of org B (routes/summaryTemplates.js): changed by an admin of org B only.
        kind: 'summaryTemplate',
        mount: '/api/summary-templates',
        router: () => require('../../routes/summaryTemplates'),
        create: async ({ orgId, userId, index }) => {
            await require('./organisation').makeOwnerOrgAdmin(userId);
            const tpl = await require('../../stores/summaryTemplateStore').create({
                scope: 'org', name: `Summary ${index}`, prompt: 'Summarise the meeting.', organizationId: orgId, createdBy: userId,
            });
            return present(tpl, 'create summary template').id;
        },
        routes: ['PATCH /api/summary-templates/:id', 'DELETE /api/summary-templates/:id'],
        bodies: { 'PATCH /api/summary-templates/:id': { name: 'A name that must not land here' } },
        orgAdminCaller: true,
    },
    {
        // A playbook of user B in org B (routes/playbooks): a member of org A gets the 403 of manage_apps on the
        // writes and the playbook's 404 on the read; the admin of A, who holds manage_apps in A, the 404.
        kind: 'playbook',
        mount: '/api/playbooks',
        router: () => require('../../routes/playbooks'),
        create: async ({ orgId, userId, index }) => {
            const pb = await require('../../stores/playbookStore').createPlaybook({
                userId, organizationId: orgId, recipeId: 'invoice_tracker', title: `Playbook ${index}`,
                options: { tableMode: 'new' }, phases: [{ key: 'table', status: 'ready' }], currentPhase: 'table',
            });
            return present(pb, 'createPlaybook').id;
        },
        params: { key: 'table' },
        routes: [
            'GET /api/playbooks/:id', 'PATCH /api/playbooks/:id', 'POST /api/playbooks/:id/phases/:key/access-plan',
            'POST /api/playbooks/:id/phases/:key/register', 'POST /api/playbooks/:id/phases/:key/resolve-plan',
            'POST /api/playbooks/:id/phases/:key/retention-preview', 'POST /api/playbooks/:id/phases/:key/retry',
            'POST /api/playbooks/:id/phases/:key/run', 'POST /api/playbooks/:id/phases/:key/skip', 'DELETE /api/playbooks/:id',
        ],
        orgAdminCaller: true,
    },
    {
        // A named integration connection of user B in org B (routes/integrations/connections.js): its owner, or a
        // platform admin of its organisation, changes it, so a member of org A gets the 403 of someone else's.
        kind: 'integrationConnection',
        mount: '/api/integrations/connections',
        router: () => require('../../routes/integrations/connections'),
        create: async ({ orgId, userId, index }) => {
            const conn = await require('../../stores/integrationConnectionStore').createConnection({
                ownerUserId: userId, orgId, provider: 'matrix_http', label: `Connection ${index}`,
            });
            return present(conn, 'createConnection').id;
        },
        routes: ['PATCH /api/integrations/connections/:id', 'POST /api/integrations/connections/:id/grants', 'DELETE /api/integrations/connections/:id'],
        bodies: {
            'PATCH /api/integrations/connections/:id': { label: 'A label that must not land here' },
            'POST /api/integrations/connections/:id/grants': { granteeType: 'user', granteeId: 'u-matrix-a' },
        },
        orgAdminCaller: true,
    },
];

module.exports = { FIXTURES };
