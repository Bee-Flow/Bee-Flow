// @typecheck strict
'use strict';

/**
 * The reads of studio_apps that narrow the apps they read by none of id, owner, organisation plus
 * publication, and do not say `twin_of IS NULL`, each with why a test twin (a studio_apps row with
 * `twin_of` set, owner 'twin:<appId>', never published, in no project) cannot show up through it,
 * or why it may. Read by ./twinVisibility.test.js, the way auth/openRoutes.js is read by the route
 * contract: a new open read fails that test until it excludes twins or is listed here with a reason.
 *
 * The key is `<file>#<hash of the statement>` (testUtils/studioAppsReads.js): a changed statement
 * is a new read and is judged again.
 */
module.exports = Object.freeze({
    'appStudio/studioAppQuota.js#089b92b7e572': 'Storage of the organisation: the files of a twin count in its quota on purpose.',
    'appStudio/studioAppQuota.js#cfc023db4a12': 'Storage of the organisation: the schema of a twin counts in its quota on purpose.',
    'boot/startupAppDataDatabase.mts#2df05364f82d': 'Whether any app data lives in the app database: the data of a twin does too, so it counts on purpose.',
    'compliance/checks/cra/art13-8-support-period.js#49b9593b6ce4': 'Joins the public pages of published apps; a twin is never published and has none.',
    'core/dataEngine/studioPgMigrationIo.mts#5530b4d99801': 'The apps a Postgres server moves off SQLite; a twin is only made on Postgres.',
    'projects/membership.js#8cef5868cfbf': 'Reads the owner of one app by its id (the project membership check of that app).',
    'projects/membership.js#e4584d1939b7': 'Reads the project of one app by its id; a twin is in no project.',
    'scripts/migrateStudioAppsToPg.js#680d3dd5c86a': 'An operator script over every app that is not on Postgres yet; a twin is only made on Postgres.',
    'scripts/restoreStudioComputedFields.js#2ca5c04f4c9c': 'An operator script over every app schema; a twin has a schema too, so it is repaired along on purpose.',
    'stores/appDataDbStatus.mts#506ba88a21e3': 'Warehouse bytes on the core database: the bytes of a twin are there too, so they count on purpose.',
    'stores/automationUsageStore.js#3e2903f0b6f0': 'Names the app of a usage row; a twin is never indexed as a user of an automation (the backlog excludes it).',
    'stores/datatableStore/usage.js#1184d5b59541': 'Names the app of a usage row; a twin is never indexed as a user of a data table (the backlog excludes it).',
    'stores/lib/appDataMove.mts#77bfcfb5ce2a': 'Moves the data of every app to the app database; the data of a twin moves along on purpose.',
    'stores/lib/appDataMove.mts#fccf184f6648': 'Cleans up the schemas of apps that moved; a twin that moved is cleaned up the same way.',
    'stores/studioApp/apps.js#d0472ec9c98d': 'Published apps of the given projects; a twin is never published and in no project.',
    'stores/studioApp/apps.js#f79a82e2dbc7': 'Whether any app is in a project; a twin is in no project.',
    'stores/studioApp/goLiveReports.mts#63948838fbed': 'The published versions of one app (v.app_id = $1); a twin has no versions.',
    'stores/studioApp/goLiveReports.mts#be8c9867fbaf': 'The published versions of one app (v.app_id = $1); a twin has no versions.',
    'stores/studioApp/goLiveSchema.mts#ecbcfa529712': 'A one-time fill of the versions of published apps; a twin is never published.',
    'stores/studioApp/goLiveWatch.mts#5d2dbb7b93e2': 'Joins the go-live watches; a watch starts only when an app is published, and a twin is never published.',
    'stores/studioApp/publication.js#b7c2f154d145': 'Counts the apps per project; a twin is in no project.',
    'stores/studioApp/publication.js#d13dfe5b2788': 'The apps of one project; a twin is in no project.',
    'stores/studioApp/testFixtures.mts#b17e6a7a9b57': 'Removes extra twin rows of one app before the unique index on twin_of: it reads only twins, never lists them.',
    'stores/studioAppData/connectorSync.js#f9c4de4880ac': 'Joins the due connector syncs; a twin has none (its data model has no connectors).',
    'stores/studioAppData/restorePointStore.mts#f8b6da65ef30': 'Joins the restore points of the data model; a twin saves its model without restore points.',
});
