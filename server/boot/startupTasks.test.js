// @typecheck strict
/**
 * Background work is started by boot, by name, and not by requiring the module
 * that owns it. The other side of that rule is that a start() nobody calls is a
 * job that silently never runs, so this file holds the wiring: the two phases
 * that start module-owned work are part of runStartupTasks(), and they call the
 * start of the config invalidation listener, the reminder checker, the cowork
 * runner and the coverage prune.
 *
 * The modules themselves are covered next to their source
 * (stores/reminderStore.start.test.js, core/cowork/coworkRunner.start.test.js,
 * core/aiTaskRunner.start.test.js, stores/configInvalidation.test.js).
 *
 * Run: node --test boot/startupTasks.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const log = require('../telemetry/log');
const { runStartupTasks, STARTUP_PHASES, studioEngineReplicaWarning, studioEngineValueWarning } = require('./startupTasks');
const { startConfigInvalidationListener, startModuleSchedulers, startSupportAndSyncJobs } = require('./startupJobs');
const { startStudioEngineMigration } = require('./startupStudioEngine.mts');

/**
 * A module double whose start() records its name.
 * @param {string[]} calls
 * @param {string} name
 */
function startable(calls, name) {
    return { start: () => { calls.push(name); } };
}

test('runStartupTasks runs every phase once, in the listed order and without arguments', () => {
    const real = STARTUP_PHASES.slice();
    /** @type {string[]} */
    const ran = [];
    const doubles = real.map((phase) => (/** @type {unknown[]} */ ...args) => {
        assert.equal(args.length, 0, `${phase.name} is called without arguments, so its test seam stays empty`);
        ran.push(phase.name);
    });
    STARTUP_PHASES.splice(0, STARTUP_PHASES.length, ...doubles);
    try {
        runStartupTasks();
    } finally {
        STARTUP_PHASES.splice(0, STARTUP_PHASES.length, ...real);
    }
    assert.deepEqual(ran, real.map((phase) => phase.name));
    assert.equal(new Set(real).size, real.length, 'no phase is listed twice');
});

test('the phases that start module-owned background work are part of boot', () => {
    assert.equal(STARTUP_PHASES[0], startConfigInvalidationListener, 'the config listener starts before the phases that read config');
    assert.ok(STARTUP_PHASES.includes(require('../stores/serverSettings.mts').start), 'other replicas refresh server settings');
    assert.ok(STARTUP_PHASES.includes(startModuleSchedulers), 'the module schedulers are a boot phase');
});

test('the scheduler phase starts the reminder checker, the cowork runner and the coverage prune, once each', () => {
    /** @type {string[]} */
    const calls = [];
    startModuleSchedulers({
        reminderStore: startable(calls, 'reminderStore'),
        coworkRunner: startable(calls, 'coworkRunner'),
        aiTaskRunner: startable(calls, 'aiTaskRunner'),
    });
    assert.deepEqual(calls, ['reminderStore', 'coworkRunner', 'aiTaskRunner']);
});

test('a scheduler that fails to start is reported by name and does not stop the ones after it', (t) => {
    /** @type {string[]} */
    const calls = [];
    const warn = t.mock.method(log, 'warn', () => {});
    startModuleSchedulers({
        reminderStore: { start: () => { throw new Error('boom'); } },
        coworkRunner: startable(calls, 'coworkRunner'),
        aiTaskRunner: startable(calls, 'aiTaskRunner'),
    });
    assert.deepEqual(calls, ['coworkRunner', 'aiTaskRunner']);
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(warn.mock.calls[0].arguments, ['[Server] Reminder checker start failed:', 'boom']);
});

test('the listener phase starts the config invalidation listener and survives a start that throws', (t) => {
    let started = 0;
    startConfigInvalidationListener({ configStore: { startInvalidationListener: () => { started += 1; } } });
    assert.equal(started, 1);

    const warn = t.mock.method(log, 'warn', () => {});
    assert.doesNotThrow(() => startConfigInvalidationListener({
        configStore: { startInvalidationListener: () => { throw new Error('no pg'); } },
    }));
    assert.deepEqual(warn.mock.calls[0].arguments, ['[Server] Config invalidation listener start failed:', 'no pg']);
});

// The boot warning for a server in Kubernetes on the single-replica App Studio engine.

test('in a cluster on the SQLite engine: a warning that names the variable, the way out and the one-replica case', () => {
    const line = studioEngineReplicaWarning({ inCluster: true, engine: 'sqlite' });
    assert.ok(line, 'a warning');
    assert.ok(line.includes('STUDIO_APP_ENGINE=sqlite'), 'it names the setting that keeps the server on SQLite');
    assert.ok(line.includes('remove STUDIO_APP_ENGINE (or set STUDIO_APP_ENGINE=pg)'), line);
    assert.ok(line.includes('moves the apps to Postgres by itself at start'), 'no manual step is named: the server does the move');
    assert.ok(!line.includes('migrateStudioAppsToPg'), line);
    assert.ok(line.includes('With one replica this line does not apply'), 'the server cannot see the replica count, so the line says when to ignore it');
});

test('the move of App Studio apps to Postgres is a boot phase, before the phases that start jobs', () => {
    const at = STARTUP_PHASES.indexOf(startStudioEngineMigration);
    assert.ok(at > 0, 'the phase is part of boot');
    assert.ok(at < STARTUP_PHASES.indexOf(startSupportAndSyncJobs), 'the App Studio jobs are started by a later phase, which waits for the move');
});

test('no warning on the Postgres engine, and none outside a cluster', () => {
    assert.strictEqual(studioEngineReplicaWarning({ inCluster: true, engine: 'pg' }), null);
    assert.strictEqual(studioEngineReplicaWarning({ inCluster: false, engine: 'sqlite' }), null, 'a compose install runs one server container');
    assert.strictEqual(studioEngineReplicaWarning({ inCluster: false, engine: 'pg' }), null);
});

test('an engine setting that names neither engine gets one line that says what the server does instead', () => {
    const line = studioEngineValueWarning('sqllite');
    assert.ok(line, 'a mistyped value is said aloud');
    assert.ok(line.includes('"sqllite"'), 'it quotes what was read');
    assert.ok(line.includes('runs on Postgres'), 'it says what the server does');
    assert.ok(line.includes('STUDIO_APP_ENGINE=sqlite'), 'and what keeps a server on SQLite');
    assert.strictEqual(studioEngineValueWarning(null), null, 'nothing to say about pg, sqlite or no value');
    assert.ok(String(studioEngineValueWarning('x'.repeat(500))).length < 300, 'a long value does not fill the log');
});
