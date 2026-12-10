'use strict';

/**
 * A real SQLite database (better-sqlite3, in memory) for a test that runs data
 * model migrations the way the App Studio store runs them.
 *
 *   const db = memorySqlite();
 *   applyGuarded(db, planMigration(oldModel, newModel, { dialect: 'sqlite' }));
 */

const Database = require('better-sqlite3');
const { applyPlanTolerantly } = require('../core/dataEngine/dataModel/tolerantDdl');
const { assertPageStatement } = require('../stores/lib/sqliteStatementGuard');

/** An empty in-memory database with foreign keys on. */
function memorySqlite() {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    return db;
}

/**
 * Run a plan the way stores/studioAppDbStore.applyMigration does: every
 * statement and probe past the statement guard, then all of it in one transaction.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ statements: string[], probes: Array<{ sql: string }> }} planned
 */
function applyGuarded(db, planned) {
    for (const s of planned.statements) assertPageStatement(s);
    for (const pr of planned.probes) assertPageStatement(pr.sql);
    return db.transaction(() => applyPlanTolerantly(db, planned.statements, { probes: planned.probes, log: { warn() {} } }))();
}

module.exports = { memorySqlite, applyGuarded };
