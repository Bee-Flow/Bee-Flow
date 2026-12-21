// @typecheck
/**
 * The route table of /api/studio-apps (routes/studioApps.js), pinned.
 *
 * A characterisation test for the split of studioApps.js into
 * routes/studioApps/*: whatever file a handler lives in, the router must keep
 * answering the same method + path with the same middleware chain, and every
 * literal path (`/catalog`, `/templates`, `/mine`, `/usage`, `/import`) must
 * still be matched BEFORE the `/:id` route of the same method that would
 * otherwise swallow it. The handlers' behaviour is pinned by
 * studioApps.test.js; this file pins the shape that test cannot see.
 *
 * Run: cd server && node --test routes/studioApps.routes.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');

h.recordDb();
const router = require('./studioApps');

/** Every route the router answers, in matching order, sub-routers flattened. */
function routeTable(r) {
    const out = [];
    for (const layer of r.stack) {
        if (layer.route) {
            out.push({
                method: Object.keys(layer.route.methods).join(','),
                path: layer.route.path,
                chain: layer.route.stack.map((s) => s.handle),
            });
        } else if (layer.handle && Array.isArray(layer.handle.stack)) {
            // A sub-router mounted with router.use('/', …): its routes are ours.
            out.push(...routeTable(layer.handle));
        } else {
            out.push({ method: 'use', path: '*', chain: [layer.handle] });
        }
    }
    return out;
}

const table = routeTable(router);
const nameOf = (fn) => fn.name || '<anonymous>';
const line = (r) => `${r.method} ${r.path} ${r.chain.map(nameOf).join(' ')}`;

const EXPECTED = [
    'delete /:id requireAuth requireManageApps <anonymous>',
    'delete /:id/builders/:userId requireAuth gateBuildableApp validateRequest <anonymous>',
    'delete /:id/code/file requireAuth requireManageApps validateRequest deleteFile',
    'delete /:id/public-pages/:token requireAuth requireManageApps <anonymous>',
    'delete /:id/tests/:testId requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'delete /:id/tests/:testId/baseline/proposal requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'delete /libraries/:libraryId requireAuth requireManageApps validateRequest <anonymous>',
    'delete /templates/:templateId requireAuth requireManageApps <anonymous>',
    'get / requireAuth <anonymous>',
    'get /:id requireAuth <anonymous>',
    'get /:id/ai-capabilities requireAuth gateOwnedApp <anonymous>',
    'get /:id/builders requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/code requireAuth validateRequest overview',
    'get /:id/code/artifacts/:digest requireAuth validateRequest artifact',
    'get /:id/code/file requireAuth validateRequest readFile',
    'get /:id/data-model/parts requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/data-model/versions requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/data-model/versions/:version requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/draft requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/draft/step-diff requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/export requireAuth requireManageApps gateOwnedApp <anonymous>',
    'get /:id/golive requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/golive/waiting requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/pending-changes requireAuth gateBuildableApp validateRequest <anonymous>',
    'get /:id/public-pages requireAuth gateBuilder <anonymous>',
    'get /:id/ref requireAuth validateRequest <anonymous>',
    'get /:id/runs requireAuth gateBuilder validateRequest <anonymous>',
    'get /:id/runs/:runId requireAuth gateBuilder validateRequest <anonymous>',
    'get /:id/runtime requireAuth validateRequest <anonymous>',
    'get /:id/tests requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/tests/:testId requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/tests/:testId/baseline requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/tests/:testId/runs requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/tests/data requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/triggers requireAuth requireManageApps gateOwnedApp <anonymous>',
    'get /:id/triggers/:triggerId/webhook requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'get /:id/versions requireAuth gateBuilder <anonymous>',
    'get /catalog requireAuth <anonymous>',
    'get /libraries requireAuth validateRequest <anonymous>',
    'get /libraries/:libraryId requireAuth validateRequest <anonymous>',
    'get /libraries/:libraryId/releases requireAuth validateRequest <anonymous>',
    'get /libraries/:libraryId/releases/:releaseHash requireAuth validateRequest <anonymous>',
    'get /mine requireAuth <anonymous>',
    'get /templates requireAuth <anonymous>',
    'get /templates/:templateId requireAuth <anonymous>',
    'get /templates/:templateId/export requireAuth requireManageApps validateRequest stampExport <anonymous>',
    'get /usage requireAuth <anonymous> <anonymous>',
    'patch /:id/nextcloud-menu requireAuth requireManageApps validateRequest <anonymous>',
    'patch /:id/publish requireAuth requireManageApps validateRequest <anonymous>',
    'post / requireAuth requireManageApps validateRequest <anonymous>',
    'post /:id/builders requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/check requireAuth gateBuilder validateRequest <anonymous>',
    'post /:id/code/build requireAuth requireManageApps codeBuildBudget validateRequest buildTree',
    'post /:id/code/check-model requireAuth codeBuildBudget validateRequest checkModel',
    'post /:id/code/check-step requireAuth requireManageApps codeBuildBudget validateRequest checkStep',
    'post /:id/code/errors requireAuth rateLimitMiddleware validateRequest reportErrors',
    'post /:id/data-model/versions/:version/restore requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/golive/approval requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/golive/run requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/pending-changes/:changeId/confirm requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/pending-changes/:changeId/reject requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/public-pages requireAuth requireManageApps validateRequest <anonymous>',
    'post /:id/template-upgrade requireAuth requireManageApps validateRequest <anonymous>',
    'post /:id/tests requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/tests/:testId/baseline/approve requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/tests/:testId/confirm requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/tests/data/propose requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/tests/run requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/triggers/:triggerId/webhook/rotate requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/triggers/:triggerId/webhook/secret requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'post /:id/versions/:versionId/republish requireAuth requireManageApps validateRequest <anonymous>',
    'post /:id/versions/:versionId/restore requireAuth requireManageApps validateRequest <anonymous>',
    'post /import requireAuth requireManageApps rateLimitMiddleware <anonymous>',
    'post /libraries requireAuth requireManageApps validateRequest <anonymous>',
    'post /libraries/:libraryId/releases requireAuth requireManageApps validateRequest <anonymous>',
    'post /templates/import requireAuth requireManageApps rateLimitMiddleware <anonymous>',
    'put /:id requireAuth requireManageApps validateRequest <anonymous>',
    'put /:id/code/file requireAuth requireManageApps validateRequest writeFile',
    'put /:id/data-model/parts requireAuth gateBuildableApp validateRequest <anonymous>',
    'put /:id/definition requireAuth requireManageApps validateRequest <anonymous>',
    'put /:id/draft requireAuth gateBuildableApp validateRequest <anonymous>',
    'put /:id/golive/policy requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'put /:id/tests/:testId requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'put /:id/tests/data requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'put /:id/triggers/:triggerId requireAuth requireManageApps gateOwnedApp validateRequest <anonymous>',
    'put /libraries/:libraryId requireAuth requireManageApps validateRequest <anonymous>',
];

test('the router answers exactly the same routes with the same middleware chain', () => {
    assert.deepStrictEqual(table.map(line).sort(), EXPECTED);
});

test('a literal path is matched before the parameter route of the same method that would take it', () => {
    const pattern = (p) => new RegExp(`^${p.replace(/:[^/]+/g, '[^/]+')}$`);
    for (const [i, param] of table.entries()) {
        if (!param.path.includes(':')) continue;
        for (const [j, literal] of table.entries()) {
            if (i === j || literal.method !== param.method) continue;
            if (!pattern(param.path).test(literal.path)) continue;
            assert.ok(j < i, `${literal.method.toUpperCase()} ${literal.path} must come before ${param.path}, `
                + 'or the parameter route answers it');
        }
    }
});

test('the authoring routes share ONE manage_apps gate, the second link of their chain', () => {
    const AUTHORING = [
        'delete /:id', 'delete /:id/public-pages/:token', 'delete /templates/:templateId',
        'get /:id/export', 'get /templates/:templateId/export', 'patch /:id/nextcloud-menu', 'patch /:id/publish',
        'post /', 'post /:id/public-pages', 'post /:id/template-upgrade',
        'post /:id/versions/:versionId/restore', 'post /import', 'post /templates/import',
        'put /:id', 'put /:id/definition', 'get /:id/triggers', 'get /:id/triggers/:triggerId/webhook',
        'put /:id/triggers/:triggerId', 'post /:id/triggers/:triggerId/webhook/secret',
        'post /:id/triggers/:triggerId/webhook/rotate',
        'get /:id/tests', 'get /:id/tests/:testId', 'get /:id/tests/:testId/runs', 'post /:id/tests', 'put /:id/tests/:testId',
        'delete /:id/tests/:testId', 'post /:id/tests/:testId/confirm', 'get /:id/tests/:testId/baseline', 'post /:id/tests/:testId/baseline/approve', 'delete /:id/tests/:testId/baseline/proposal', 'post /:id/tests/run',
        'get /:id/tests/data', 'put /:id/tests/data', 'post /:id/tests/data/propose',
        'get /:id/golive', 'get /:id/golive/waiting', 'post /:id/golive/run', 'put /:id/golive/policy', 'post /:id/golive/approval',
        'post /:id/builders', 'post /:id/pending-changes/:changeId/confirm', 'post /:id/pending-changes/:changeId/reject',
        'post /:id/data-model/versions/:version/restore',
        'put /:id/code/file', 'delete /:id/code/file', 'post /:id/code/build', 'post /:id/code/check-step',
        'post /libraries', 'put /libraries/:libraryId', 'delete /libraries/:libraryId', 'post /libraries/:libraryId/releases',
    ];
    const gates = new Set(AUTHORING.map((key) => {
        const r = table.find((x) => `${x.method} ${x.path}` === key);
        assert.ok(r, `${key} is gone`);
        return r.chain[1];
    }));
    assert.strictEqual(gates.size, 1, 'every authoring route goes through the same requireManageApps instance');
    // And the reads do not: using an app is not building one.
    for (const key of ['get /:id', 'get /:id/runtime', 'get /', 'get /catalog']) {
        const r = table.find((x) => `${x.method} ${x.path}` === key);
        assert.ok(!gates.has(r.chain[1]), `${key} must not require manage_apps`);
    }
});

test('each rate limiter is its own instance (separate budgets for template and app imports)', () => {
    const limiter = (key) => table.find((x) => `${x.method} ${x.path}` === key).chain[2];
    assert.notStrictEqual(limiter('post /import'), limiter('post /templates/import'));
});
