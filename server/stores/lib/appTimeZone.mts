/**
 * The time zone an app's data is computed in: the zone every transaction on the app's schema sets
 * (pgAppEnginePartsTx.js, `withAppTx`), so `col::date`, a day or month bucket and a stored computed
 * date give the app's local day, for reads and writes alike.
 *
 *   1. `calendar.timeZone` in the data model, once the data model has a calendar;
 *   2. else `format.timeZone` of the published definition;
 *   3. else, for an app that was never published, `format.timeZone` of its draft, so the owner sees
 *      the same days before and after the first publish;
 *   4. else none: the transaction keeps the database session's zone, exactly as before, so the
 *      charts of an app made before the zone was set do not move.
 *
 * Postgres applies the zone, so a zone counts only when Postgres knows it by that name
 * (`pg_timezone_names`): a name only this runtime knows would abort every transaction that sets
 * it, and an offset such as "+01:00" Postgres reads as a POSIX zone, west of Greenwich, the
 * opposite of what it says. Either falls back to the session's zone, as in step 4.
 *
 * A new app gets a zone when it is made (`newAppTimeZone`), seeded by appStudio/defaultAppFormat.js
 * for a blank app (routes/studioApps/crud.js), an app the assistant starts
 * (appStudio/builderTools/persistence.js), an app made from a template (crud.js and
 * app_apply_template, when the template names no zone) and the app a playbook makes
 * (routes/playbooks/phaseFlow.js). An imported or installed app keeps the format it brings.
 */

/** The zone a new app is given. Organisations have no zone setting of their own yet; this is the product's default zone, the one schedules use too. */
export const DEFAULT_APP_TIME_ZONE = 'Europe/Amsterdam';

/**
 * Whether `tz` is a zone name this runtime knows (an IANA name). An offset ("+01:00", "-05") is
 * refused: this runtime reads it east of Greenwich, Postgres west.
 */
export function isTimeZone(tz: unknown): tz is string {
    if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
    if (tz.startsWith('+') || tz.startsWith('-')) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

/** The zone of a new app: the organisation's zone (the product default until organisations have one). */
export function newAppTimeZone(): string {
    return DEFAULT_APP_TIME_ZONE;
}

type RunQuery = (sql: string, params?: unknown[]) => Promise<{ rows?: Array<Record<string, unknown>> }>;

/**
 * The zone names Postgres knows, lower-cased to the name as Postgres lists it. Read once per
 * database connection function (the list only changes with a Postgres upgrade); a failed read is
 * not kept, so the next lookup tries again.
 */
const knownZones = new WeakMap<RunQuery, Promise<Map<string, string>>>();

function postgresZones(runQuery: RunQuery): Promise<Map<string, string>> {
    let found = knownZones.get(runQuery);
    if (!found) {
        found = runQuery('SELECT name FROM pg_timezone_names').then((res) => {
            const names = new Map<string, string>();
            for (const row of res.rows ?? []) {
                if (typeof row.name === 'string') names.set(row.name.toLowerCase(), row.name);
            }
            return names;
        });
        knownZones.set(runQuery, found);
        found.catch(() => knownZones.delete(runQuery));
    }
    return found;
}

/**
 * The app's data zone from its rows (see the order above), as Postgres names it, or null when it
 * has none or names a zone Postgres or this runtime does not know. `runQuery` is a pooled query
 * outside the app transaction.
 */
export async function readAppTimeZone(runQuery: RunQuery, appId: string): Promise<string | null> {
    const res = await runQuery(
        `SELECT COALESCE(
                    m.model->'calendar'->>'timeZone',
                    CASE WHEN jsonb_typeof(a.published_definition) = 'object'
                         THEN a.published_definition->'format'->>'timeZone'
                         ELSE a.definition->'format'->>'timeZone' END
                ) AS tz
           FROM studio_apps a
           LEFT JOIN studio_app_data_meta m ON m.app_id = a.id
          WHERE a.id = $1`,
        [appId],
    );
    const tz = res.rows?.[0]?.tz;
    if (!isTimeZone(tz)) return null;
    return (await postgresZones(runQuery)).get(tz.toLowerCase()) ?? null;
}
