'use strict';

/**
 * `model.calendar` at save time: refused shapes and zones, kept through canonicalize under data
 * model version 2, and what a save changes about it (made, changed, a zone that moved).
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { canonicalizeDataModel, validateDataModel } = require('../dataModel');

const TABLE = { id: 'tbl_a1b2c3', key: 'orders', name: 'Orders', fields: [{ id: 'fld_a1b2c3', key: 'title', name: 'Title', type: 'text' }] };
const NOW = new Date('2026-06-01T00:00:00Z');

/** @type {any} */
let cv;
test.before(async () => { cv = await import('./calendarValidate.mts'); });

test('a calendar with a bad zone, an offset, a month 13 or a span past the limit is refused with a sentence', () => {
    assert.deepEqual(cv.calendarErrors({ calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4 } }, NOW), []);
    assert.match(cv.calendarErrors({ calendar: { timeZone: 'Mars/Olympus' } }, NOW).join(' '), /no time zone/);
    assert.match(cv.calendarErrors({ calendar: { timeZone: '+01:00' } }, NOW).join(' '), /an offset/);
    assert.match(cv.calendarErrors({ calendar: { timeZone: 'UTC', fiscalYearStartMonth: 13 } }, NOW).join(' '), /1 \(January\) to 12/);
    assert.match(cv.calendarErrors({ calendar: { timeZone: 'UTC', firstYear: 1000, lastYear: 2000 } }, NOW).join(' '), /STUDIO_MEASURE_CALENDAR_MAX_YEARS/);
    assert.match(cv.calendarErrors({ calendar: { fiscalYearStartMonth: 4 } }, NOW).join(' '), /calendar.timeZone/);
    assert.deepEqual(cv.calendarErrors({ tables: [] }, NOW), []);
});

test('canonicalize keeps the calendar, drops unknown keys and needs data model version 2', () => {
    const { model, repairs } = canonicalizeDataModel({ tables: [TABLE], calendar: { weekStart: 'sunday', timeZone: 'Europe/Amsterdam', colour: 'red' } });
    assert.deepEqual(model.calendar, { timeZone: 'Europe/Amsterdam', weekStart: 'sunday' });
    assert.equal(model.modelVersion, 2);
    assert.ok(repairs.some((r) => /dropped calendar keys colour/.test(r)), repairs.join(' | '));
    assert.equal(canonicalizeDataModel({ tables: [TABLE] }).model.calendar, undefined);
    const bad = validateDataModel(canonicalizeDataModel({ tables: [TABLE], calendar: { timeZone: 'Nowhere/Land' } }).model);
    assert.ok(bad.errors.some((e) => /no time zone/.test(e)), bad.errors.join(' | '));
});

test('calendarChange: made, changed, a zone that moved, removed', () => {
    const ams = { calendar: { timeZone: 'Europe/Amsterdam' } };
    assert.deepEqual(cv.calendarChange({}, ams), { created: true, changed: true, removed: false, zoneChanged: false, from: null, to: 'Europe/Amsterdam' });
    assert.equal(cv.calendarChange(ams, { calendar: { timeZone: 'Europe/Amsterdam' } }).changed, false);
    const moved = cv.calendarChange(ams, { calendar: { timeZone: 'Europe/London' } });
    assert.equal(moved.zoneChanged, true);
    assert.equal(moved.changed, true);
    assert.equal(cv.calendarChange(ams, { calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 4 } }).zoneChanged, false);
    assert.equal(cv.calendarChange(ams, {}).removed, true);
});
