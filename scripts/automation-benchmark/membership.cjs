'use strict';

const assert = require('node:assert/strict');
const { clientPool, headers } = require('./metrics.cjs');

// Keep the original session throughout. A permission change made on one
// node must be reflected by all readers on the next request.
module.exports = async function membership(ctx) {
    const { replicas, uid, aid, query, write } = ctx;
    const user = 1;
    const pool = clientPool(ctx, replicas);
    let checks = 0;
    async function request(node, path, status, method = 'GET', data = null) {
        const change = method !== 'GET';
        const response = await pool.request(node, {
            path: '/api' + path,
            method,
            headers: {
                ...headers(ctx, user),
                ...(change ? { origin: 'http://localhost:3002', 'content-type': 'application/json' } : {}),
            },
            body: change ? JSON.stringify(data) : undefined,
        });
        const result = await response.body.json();
        assert.equal(response.statusCode, status, 'membership ' + method + ' ' + path + ' (' + result.code + ')');
        checks++;
        return result;
    }
    const get = (node, path, status) => request(node, '/automation' + path, status);
    async function verify(localGrant, admin = false) {
        for (let node = 1; node <= replicas; node++) {
            const { automation } = await get(node, '/' + aid(0, 2), 200);
            assert.equal(automation.myRole, admin ? 'owner' : 'view');
            assert.equal(automation.accessVia, admin ? 'admin' : 'share');
            assert.equal(automation.builderSession, null);
            const list = await get(node, '/_runs/org?limit=3', localGrant ? 200 : 403);
            const counts = await get(node, '/_runs/org/facets?range=24', localGrant ? 200 : 403);
            if (localGrant) {
                assert.equal(list.scope, 'org');
                assert.equal(list.runs.length, 3);
                assert.ok(list.runs.every((r) => !r.triggerPayload && !r.startedBy && !r.userId));
                assert.equal(counts.scope, 'org');
            } else {
                assert.ok(!list.runs && !counts.facets);
            }
        }
    }
    const setGroups = async (groups) => {
        const update = await query('UPDATE users SET groups=$1 WHERE id=$2', [JSON.stringify(groups), uid(user)]);
        assert.equal(update.rowCount, 1);
    };
    async function verifyAuthor(allowed) {
        const own = '/' + aid(user, 1);
        for (let node = 1; node <= replicas; node++) {
            const { automation } = await get(node, own, 200);
            const edit = { expectedRevision: automation.draftRevision, title: 'One team ' + node };
            const saved = await request(node, '/automation' + own, allowed ? 200 : 403, 'PUT', edit);
            if (allowed) {
                assert.equal(saved.automation.title, edit.title);
                continue;
            }
            assert.equal(saved.code, 'automation_author_required');
            for (const [method, path, data] of [
                ['POST', '/automation', { title: 'Missing grant', definition: ctx.def }],
                ['POST', '/automation' + own + '/run', { test: true }],
                ['POST', '/automation' + own + '/dry-run', {}],
                ['GET', '/automation/builder/session' + own, null],
                ['POST', '/step', {}],
            ]) {
                const denied = await request(node, path, 403, method, data);
                assert.equal(denied.code, 'automation_author_required', path);
            }
            const forms = await get(node, '/forms', 200);
            assert.ok(Array.isArray(forms.forms));
        }
    }
    async function verifyForm(automation, canBuild, canBrowse = true) {
        for (let node = 1; node <= replicas; node++) {
            const directory = await get(node, '/forms', canBrowse ? 200 : 403);
            const item = await get(node, '/forms/' + automation.id, canBrowse ? 200 : 403);
            if (!canBrowse) {
                assert.ok(!directory.forms && !item.form);
                continue;
            }
            const row = directory.forms.find(f => f.automationId === automation.id);
            assert.equal(directory.canBuild, canBuild);
            assert.equal(row.mine, true);
            assert.equal(row.canManage, canBuild);
            assert.equal(item.form.canManage, canBuild);
            assert.equal(!!item.form.definition, canBuild);
            assert.equal(!!item.form.draftRevision, canBuild);
            assert.equal(!!item.form.questions, canBuild);
            assert.equal(!!item.form.pages, canBuild);
            assert.equal(!!item.form.testLink, canBuild);
        }
    }
    const setPolicy = (enabled, forms = true) => query(
        `INSERT INTO config (key, value, updated_at) VALUES ($1,$2,NOW())
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`,
        ['org_role_permissions_' + ctx.org, JSON.stringify({ member: [...(forms ? ['use_forms'] : []), ...(enabled ? ['use_automations'] : [])] })],
    );
    try {
        const local = 'bench_local_log';
        const remote = 'bench_external_admin';
        const admin = 'bench_admin_role';
        const runOnly = 'bench_manual';
        await query(
            `INSERT INTO groups(id, "organizationId", name, permissions, "orgRole")
              VALUES ($1, $2, 'Local log', $4, NULL), ($3, 'bench_other', 'Remote admin', $5, 'org_admin'),
                     ($6, $2, 'Local admin', $4, 'org_admin'), ($7, $2, 'May start', '[]', NULL)`,
            [local, ctx.org, remote, JSON.stringify(['manage_automations']),
                JSON.stringify(['manage_automations', 'use_automations', 'use_forms']), admin, runOnly],
        );
        await query(
            `INSERT INTO automation_shares (id,automation_id,principal_type,principal_id,role,created_by)
              VALUES ('bench_runtime',$1,'group',$2,'run',$3)`,
            [aid(0, 1), runOnly, uid(0)],
        );
        await setGroups([ctx.group, remote]);
        await verify(false);
        await setGroups([ctx.group, remote, local]);
        await verify(true);
        await setGroups([ctx.group, remote, admin]);
        await verify(true, true);
        await setGroups([ctx.group, remote]);
        await verify(false);
        await verifyAuthor(true);
        const trigger = {
            ...ctx.def.trigger, kind: 'form',
            form: { title: 'Membership check', fields: [{ name: 'note', label: 'Note', type: 'text' }] },
        };
        const { automation } = await request(1, '/automation', 200, 'POST', {
            title: 'Private authoring check', definition: { ...ctx.def, trigger },
        });
        await request(1, '/automation/forms/' + automation.id + '/test-link', 201, 'POST', {});
        await verifyForm(automation, true);
        await setGroups([remote, runOnly]);
        await verifyAuthor(false);
        await verifyForm(automation, false);
        await setPolicy(true);
        await verifyAuthor(true);
        await verifyForm(automation, true);
        await setPolicy(false, false);
        await verifyForm(automation, false, false);
        await setPolicy(false);
        await verifyForm(automation, false);
        await verifyAuthor(false);
        for (let node = 1; node <= replicas; node++) {
            const started = await request(node, '/automation/' + aid(0, 1) + '/run', 200, 'POST', {});
            assert.equal(started.run.status, 'success');
        }
        await setGroups([]);
        for (let node = 1; node <= replicas; node++) {
            const denied = await get(node, '/' + aid(0, 2), 403);
            assert.ok(!denied.automation);
            await request(node, '/automation/' + aid(0, 1) + '/run', 403, 'POST', {});
        }
        await query("UPDATE users SET status='suspended' WHERE id=$1", [uid(user)]);
        await get(1, '/' + aid(user, 1), 401);
        write({ phase: 'membership', replicas, checks, publishedStarts: replicas });
    } finally {
        await pool.destroy();
    }
};
