// @typecheck strict
'use strict';

const { settingValue } = require('../config/serverSettings/current.mts');

const configured = Number.parseInt(settingValue('AUTOMATION_RUN_RETENTION_DAYS') ?? '', 10);
const RETENTION_DAYS = Number.isFinite(configured) ? configured : 90;

/** A zero or negative platform value imposes no upper bound on this setting.
 * @param {number} days @param {number} [platformDays] */
function effectiveRetentionDays(days, platformDays = RETENTION_DAYS) {
    return platformDays > 0 ? Math.min(days, platformDays) : days;
}

module.exports = { RETENTION_DAYS, effectiveRetentionDays };
