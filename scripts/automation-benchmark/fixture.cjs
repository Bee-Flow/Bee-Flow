'use strict';
const assert = require('node:assert/strict');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Socket } = require('node:net');
const count = 20,
    history = 50,
    shared = 5,
    size = 8;
// User 0 shares five flows with the group. N+1 belongs to another tenant.
const uid = (n) => 'bench_u_' + n,
    aid = (n, i) => 'bench_a_' + n + '_' + i;
const group = 'bench_members',
    org = 'bench_one';
const def = {
    schemaVersion: 2,
    trigger: { id: 'start', type: 'trigger', kind: 'manual', label: 'Manual start' },
    steps: [],
    edges: [],
};
for (let i = 1; i <= size; i++) {
    const id = 's' + i;
    def.steps.push({
        id,
        type: 'set',
        label: 'Prepare report ' + i,
        fields: {
            number: { kind: 'literal', value: i },
            label: { kind: 'literal', value: 'Monthly totals for team ' + i },
        },
    });
    def.edges.push({ from: i === 1 ? 'start' : 's' + (i - 1), to: id });
}
async function seed({ pg, users: N }) {
    const client = await pg.connect();
    const q = (text, params = []) => client.query(text, params);
    try {
        await q('BEGIN');
        assert.equal((await q("SELECT count(*) FROM users WHERE id LIKE 'bench_%'")).rows[0].count, '0');
        await q(
            `INSERT INTO organizations (id, name) VALUES ($1, 'Benchmark customer'),('bench_other','Other customer')`,
            [org],
        );
        await q(
            `INSERT INTO groups (id,"organizationId",name,permissions) VALUES ($1,$2,'Benchmark authors',$3)`,
            [group, org, JSON.stringify(['use_automations'])],
        );
        // A directory can have hundreds of unrelated groups. Neither
        // their grants nor the cost of loading their metadata should grow
        // with the number of active requests from the benchmark group.
        await q(
            `INSERT INTO groups (id,"organizationId",name,permissions)
              SELECT 'bench_directory_'||i,$1,'Team '||i,$2 FROM generate_series(1,500) AS i`,
            [org, JSON.stringify(['manage_automations'])],
        );
        await q(
            `INSERT INTO users(id,username,"displayName",role,"organizationId","orgRole",groups,status)
 SELECT 'bench_u_'||n,'bench_u_'||n,'Test user '||n,'user',CASE WHEN n>$1 THEN 'bench_other' ELSE $2 END,'member',CASE WHEN n BETWEEN 1 AND $1 THEN $3 ELSE '[]' END,'active'
 FROM generate_series(0,$1::int+1) AS n`,
            [N, org, JSON.stringify([group])],
        );
        const session = {
            draft: def,
            messages: Array.from({ length: 6 }, (_, i) => ({
                role: i % 2 ? 'assistant' : 'user',
                content: 'Private test history. '.repeat(30),
            })),
        };
        await q(
            `INSERT INTO automations (id,user_id,organization_id,title,definition_json,version,is_active,is_draft,needs_first_run_confirm,trigger_type,live_definition_json,live_version,live_at,builder_session,created_at,updated_at)
 SELECT 'bench_a_'||n||'_'||i,'bench_u_'||n,CASE WHEN n>$1 THEN 'bench_other' ELSE $2 END,'Report '||n||' · '||i, $3::jsonb,1,false,false,false,'manual',$3::jsonb,1,now(), $4::jsonb,now()-interval '3 months',now()-i*interval '1 hour'
 FROM generate_series(0,$1::int+1) AS n CROSS JOIN generate_series(1,$5::int) AS i`,
            [N, org, JSON.stringify(def), JSON.stringify(session), count],
        );
        await q(
            `INSERT INTO automation_shares (id,automation_id,principal_type,principal_id,role,created_by)
 SELECT 'bench_share_'||i,'bench_a_0_'||i,'group',$1,(ARRAY['run','view','edit','view','run'])[i],'bench_u_0' FROM generate_series(1,$2::int) AS i`,
            [group, shared],
        );
        await q(`INSERT INTO automation_versions(id,automation_id,version,definition_json,saved_by_user_id,saved_at)
 SELECT 'v_'||id,id,version,definition_json,user_id,now()-interval '3 months' FROM automations WHERE id LIKE 'bench_a_%'`);
        await q(
            `INSERT INTO automation_runs(id,automation_id,version,user_id,trigger_kind,trigger_payload,mode,status,started_at,finished_at,duration_ms,summary,root_run_id,started_by_user_id,is_test)
 SELECT 'bench_r_'||n||'_'||i,'bench_a_'||n||'_'||(1+mod(i-1,$2::int)),1,'bench_u_'||n,'manual',jsonb_build_object('fixture',i,'context',repeat('private input ',60)),'live',CASE WHEN i%10=0 THEN 'error' ELSE 'success' END,
 now()-i*interval '10 minutes',now()-i*interval '10 minutes'+interval '1 second',1000,'Finished test report '||i,'bench_r_'||n||'_'||i,'bench_u_'||n,i%7=0
 FROM generate_series(1,$1::int) AS n CROSS JOIN generate_series(1,$3::int) AS i`,
            [N, count, history],
        );
        await q(
            `INSERT INTO automation_run_steps (run_id,step_id,step_type,status,started_at,finished_at)
 SELECT r.id,'s'||s,'set',CASE WHEN r.status='error' AND s=$1 THEN 'error' ELSE 'success' END, r.started_at+s*interval '100ms',r.started_at+s*interval '100ms'+interval '80ms'
 FROM automation_runs r CROSS JOIN generate_series(1,$1::int) AS s WHERE r.id LIKE 'bench_r_%'`,
            [size],
        );
        // All 500 colleagues have run-only access to the same workflow. Its
        // owner and each colleague have their own waiting run. A scope bug
        // would reveal someone else's row, even if counts happened to match.
        await q(
            `INSERT INTO automation_runs(id,automation_id,version,user_id,trigger_kind,mode,status,
                  started_at,root_run_id,started_by_user_id,is_test)
             SELECT 'bench_wait_'||n,'bench_a_0_1',1,'bench_u_0','manual','live',
                  'awaiting_form',now(),'bench_wait_'||n,'bench_u_'||n,false FROM generate_series(0,$1::int) AS n`,
            [N],
        );
        await q('COMMIT');
        await q(
            'ANALYZE automation_versions, automations, automation_runs, automation_run_steps, automation_shares, users',
        );
    } catch (err) {
        await q('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}
// Create dummy request objects in memory to use the product's own session
// middleware. No sign-in endpoint is mounted or listening. No real users.
async function session(n, fn, establishSession) {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.url = '/';
    req.method = 'GET';
    req.originalUrl = '/';
    req.headers = { 'user-agent': 'Local performance fixture', host: '127.0.0.1' };
    req.get = (header) => req.headers[header.toLowerCase()];
    req.ip = '127.0.0.1';
    const res = new ServerResponse(req);
    try {
        await new Promise((resolve, reject) => fn(req, res, (err) => (err ? reject(err) : resolve())));
        const id = uid(n);
        const user = {
            id,
            username: id,
            displayName: 'Test user ' + n,
            role: 'user',
            organizationId: org,
            orgRole: 'member',
            groups: [group],
            status: 'active',
        };
        await establishSession(req, { user, audit: { method: 'benchmark_fixture', organizationId: org } });
        res.writeHead(204);
        const values = res.getHeader('set-cookie');
        if (!Array.isArray(values) || !values[0]) throw Error('no fixture cookie');
        return values[0].split(';')[0];
    } finally {
        socket.destroy();
    }
}
// Only synthetic users created in the empty database can get sessions.
async function sessions({ users: N, pg, fromServer }) {
    const { applyCookieSession } = fromServer('./boot/session');
    const { establishSession } = fromServer('./auth/establishSession');
    assert.equal(
        Number(
            (await pg.query(`SELECT count(*) FROM users WHERE "organizationId"=$1 AND id LIKE 'bench_u_%'`, [org]))
                .rows[0].count,
        ),
        N + 1,
    );
    const chain = [];
    applyCookieSession({ use: (fn) => chain.push(fn) }, { db: { pool: pg, getRedis: () => null } });
    const cookies = [];
    for (let n = 1; n <= N; n += 10) {
        const results = await Promise.all(
            Array.from({ length: Math.min(10, N - n + 1) }, (_, i) => session(n + i, chain[0], establishSession)),
        );
        cookies.push(...results);
    }
    assert.equal(new Set(cookies).size, N);

    return cookies;
}
module.exports = { seed, sessions, uid, aid, org, group, def, count, history, shared, size };
