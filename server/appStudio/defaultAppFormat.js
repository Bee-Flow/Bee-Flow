// @typecheck strict
'use strict';

const { cleanAppFormat } = require('../shared/format/formatClean.mjs');
const { SCHEMA_VERSION_BASE } = require('./componentSpecs');
const { requiredSchemaVersion } = require('./schemaSince.mts');
const { newAppTimeZone } = require('../stores/lib/appTimeZone.mts');
const { fallback } = require('../utils/bestEffort');

/**
 * @param {Record<string, any>} definition
 * @returns {Record<string, unknown> | null}
 */
function formatOf(definition) {
    const f = definition && definition.format;
    return f && typeof f === 'object' && !Array.isArray(f) ? /** @type {Record<string, unknown>} */ (f) : null;
}

/**
 * @param {Record<string, any>} definition
 * @param {Record<string, unknown> | null} current
 * @param {Record<string, unknown>} seed
 */
function withFormat(definition, current, seed) {
    const format = cleanAppFormat(seed);
    if (!format) return definition;
    // A definition that had a format already carries the schema version the key needs. One that gets
    // its first format moves to the lowest version its words need now, never to the newest one.
    if (current) return { ...definition, format };
    const next = { ...definition, format };
    const had = typeof definition.schemaVersion === 'number' ? definition.schemaVersion : SCHEMA_VERSION_BASE;
    return { ...next, schemaVersion: Math.max(had, requiredSchemaVersion(next)) };
}

/**
 * Give a new app's definition a time zone when its format names none, and change nothing else: the
 * zone the app's data is computed in (stores/lib/appTimeZone.mts). For an app made from a template
 * (whose own format keeps its language) and for the store's default app. `zone` defaults to the
 * organisation's zone. Pass a canonical definition: one without a format moves to the schema
 * version the key needs.
 * @param {Record<string, any>} definition
 * @param {string} [zone]
 */
function withNewAppTimeZone(definition, zone = newAppTimeZone()) {
    const current = formatOf(definition);
    if (current && typeof current.timeZone === 'string' && current.timeZone) return definition;
    return withFormat(definition, current, { ...(current || {}), timeZone: zone });
}

/**
 * Seed a new app's format with the organisation's defaults: its language when the app is created
 * without a format, and its time zone when the format names none. The zone is the one the app's
 * data is computed in (stores/lib/appTimeZone.mts), so a new app counts an evening order on its
 * local day from the start; an app whose format names no zone keeps the session's, so its charts do not shift.
 */
async function withDefaultAppFormat(/** @type {Record<string, any>} */ definition) {
    const current = formatOf(definition);
    if (current && typeof current.timeZone === 'string' && current.timeZone) return definition;
    /** @type {Record<string, unknown>} */
    const seed = { ...(current || {}), timeZone: newAppTimeZone() };
    if (!current) {
        seed.language = await require('../stores/configStore').getConfig('org_default_locale')
            .catch((/** @type {unknown} */ err) => fallback('studioApp:defaultFormat', err, null));
    }
    return withFormat(definition, current, seed);
}

module.exports = { withDefaultAppFormat, withNewAppTimeZone };
