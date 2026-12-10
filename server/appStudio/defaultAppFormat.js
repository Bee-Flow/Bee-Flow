// @typecheck strict
'use strict';

const { cleanAppFormat } = require('../shared/format/formatClean.mjs');
const { SCHEMA_VERSION_CURRENT } = require('./componentSpecs');
const { fallback } = require('../utils/bestEffort');

/** Seed the organisation's language when an app is created without a format. */
async function withDefaultAppFormat(/** @type {Record<string, any>} */ definition) {
    if (definition.format) return definition;
    const language = await require('../stores/configStore').getConfig('org_default_locale')
        .catch((err) => fallback('studioApp:defaultFormat', err, null));
    const format = cleanAppFormat({ language });
    return format ? { ...definition, format, schemaVersion: SCHEMA_VERSION_CURRENT } : definition;
}

module.exports = { withDefaultAppFormat };
