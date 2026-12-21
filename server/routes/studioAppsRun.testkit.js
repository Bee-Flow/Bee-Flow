'use strict';

const apps = new Map();
const automations = new Map();

// Faithful copy of the store's pure predicate (the real module eagerly
// connects to Postgres at require time, so it can't be loaded here).
function canReadStudioApp(app, userId, userGroupIds = [], userOrgIds = []) {
    if (!app) return false;
    if (app.userId === userId) return true;
    if (!app.isPublished) return false;
    if (!app.organizationId) return false;
    const orgIds = Array.isArray(userOrgIds) ? userOrgIds : [...(userOrgIds || [])];
    if (!orgIds.includes(app.organizationId)) return false;
    const groups = Array.isArray(app.sharedGroups) ? app.sharedGroups : [];
    if (groups.length === 0) return true;
    return groups.some(g => userGroupIds.includes(g));
}

const OWNER = 'owner-1';
const ORG = 'org-1';

// Without screens of its own, a fixture wires one open button per action: an action nothing in the app wires is the owner's alone.
const wiredScreens = (actions) => [{ id: 's1', name: 'Home', sections: [{ id: 'sec1', children: Object.keys(actions || {}).map((id, i) => ({ id: `cmp_w${i}`, type: 'button', props: {}, onClick: id })) }] }];
const defWithActions = (actions, screens) => ({ schemaVersion: 1, meta: {}, theme: {}, homeScreenId: 's1', screens: screens || wiredScreens(actions), actions: actions || {} });

let seq = 0;
function makeApp({ published = true, actionsPub, actionsDraft, screensPub, sharedGroups = [], org = ORG, owner = OWNER } = {}) {
    const id = `app-${++seq}`;
    const app = {
        id,
        userId: owner,
        organizationId: org,
        name: 'Test app',
        isPublished: published,
        sharedGroups,
        definition: defWithActions(actionsDraft, screensPub),
        publishedDefinition: actionsPub === undefined ? null : defWithActions(actionsPub, screensPub),
    };
    apps.set(id, app);
    return app;
}

function makeAutomation(id, owner = OWNER) {
    const a = { id, userId: owner, organizationId: ORG, isActive: true, title: `Automation ${id}` };
    automations.set(id, a);
    return a;
}

makeAutomation('auto-owner');
makeAutomation('auto-other', 'someone-else');
makeAutomation('auto-draft-only');

const RUN_ACTION = { kind: 'run_automation', automationId: 'auto-owner', inputMapping: null };

function actionRun(app, id, extra = {}) {
    return {
        id, userId: OWNER, status: 'running', triggerKind: 'studio_app',
        automationId: RUN_ACTION.automationId, startedByUserId: 'viewer-1',
        triggerPayload: { _studioAppId: app.id, _viewerUserId: 'viewer-1', _actionId: 'act1' },
        ...extra,
    };
}

module.exports = { apps, automations, OWNER, ORG, RUN_ACTION, actionRun, defWithActions, makeApp, makeAutomation, canReadStudioApp };
