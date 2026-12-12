/**
 * stores/studioApp/newApp.mts: the parts of a new app row that do not come from the person
 * (createStudioApp in ./apps.js). Plain TypeScript that imports nothing.
 *
 *   newAppStorage        the engine and the data database a new app is born on
 *   templateProvenance   the template columns: set only by the create-from-template route
 */

export type NewAppStorage = { engine: 'pg' | 'sqlite'; dataDatabase: string };

/**
 * The engine this server actually runs, and on Postgres the database the app's data starts in
 * (STUDIO_APP_DATABASE_URL, or the core database). The column DEFAULT is 'sqlite' for apps that
 * predate the Postgres engine; a NEW app on a pg replica must be born marked 'pg', or the engine's
 * interlock (pgAppEngine.assertOwnership) refuses to serve it. `dataLocation` is only asked on pg.
 */
export function newAppStorage(dialect: string, dataLocation: () => string): NewAppStorage {
    const engine = dialect === 'pg' ? 'pg' : 'sqlite';
    return { engine, dataDatabase: engine === 'pg' ? dataLocation() : 'core' };
}

/**
 * Template id, version and install hash as stored: a blank app keeps NULL, NULL, NULL, and a
 * version that is not a whole number is not stored.
 */
export function templateProvenance(templateId?: string, templateVersion?: unknown, templateInstallHash?: string): [string | null, number | null, string | null] {
    return [
        templateId || null,
        Number.isInteger(templateVersion) ? templateVersion as number : null,
        templateInstallHash || null,
    ];
}
