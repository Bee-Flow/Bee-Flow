'use strict';

/**
 * One database for the tests of the waiting publication (./waitingPublication.mts and
 * stores/studioApp/waitingPublications.mts): PGlite with studio_apps and the table of the waiting
 * publication, a clock the test moves, and `book(opts)` for a waiting book over that database. Two
 * books over one world stand in for two server processes; a new book is a process after a restart.
 */

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { WAITING_PUBLICATION_DDL, makeWaitingPublicationStore } = require('../../stores/studioApp/waitingPublications.mts');
const { makeWaitingBook } = require('./waitingPublication.mts');

function waitingWorld({ apps = ['app_1'] } = {}) {
    const { pg, db } = pgliteDb();
    const store = makeWaitingPublicationStore(db);
    const clock = { at: Date.parse('2026-12-11T10:00:00.000Z') };
    clock.now = () => clock.at;
    let tickets = 0;
    return {
        pg, db, store, clock,
        async setUp() {
            await pg.exec('CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)');
            await pg.exec(WAITING_PUBLICATION_DDL);
            for (const id of apps) await pg.query('INSERT INTO studio_apps (id, user_id) VALUES ($1, $2)', [id, 'owner']);
        },
        /** A book over this database: one server process. `roundRunning` and `resumeOf` as the test wants. */
        book: (opts = {}) => makeWaitingBook({ store: () => store, now: clock.now, newTicket: () => `t${(tickets += 1)}`, ...opts }),
        close: () => pg.close(),
    };
}

module.exports = { waitingWorld };
