// @typecheck strict
'use strict';
// Set the app's calendar: its zone, fiscal year and week (builderTools/measureCalendarTool.mts).
module.exports = {
    name: 'app_set_calendar',
    since: 4,
    description: 'Set the app\'s calendar, which measure queries split dates by: { timeZone?, fiscalYearStartMonth?: 1-12, weekStart?: "monday" | "sunday" | "saturday", firstYear?, lastYear? }, merged over the calendar there is; { remove: true } takes it away. '
        + 'A new calendar takes the zone of the app\'s format unless you name one. With a calendar a split by date gives every period (an empty month is 0), the fiscal levels fiscalYear, fiscalQuarter and fiscalPeriod, '
        + 'time variants (year-to-date, previous year, rolling) and ranges such as thisFiscalYear. '
        + 'The answer shows the date hierarchies and a few days as the calendar names them: check the fiscal year there. A change of timeZone moves days, so the user confirms it first.',
    schema: {
        type: 'object',
        properties: {
            timeZone: { type: 'string', description: 'The zone the app\'s days are counted in, such as "Europe/Amsterdam".' },
            fiscalYearStartMonth: { type: 'integer', description: 'The month the fiscal year starts in, 1 (January) to 12. A fiscal year is named by the year it starts in (FY2025).' },
            weekStart: { type: 'string', enum: ['monday', 'sunday', 'saturday'], description: 'The day a week starts on.' },
            firstYear: { type: 'integer', description: 'The first year of the calendar (default 1990).' },
            lastYear: { type: 'integer', description: 'The last year of the calendar (default this year plus ten).' },
            remove: { type: 'boolean', description: 'true: the app has no calendar any more.' },
        },
    },
    apply: (/** @type {Parameters<typeof import('../measureCalendarTool.mts').applySetCalendar>[0]} */ draftWrap, /** @type {unknown} */ args) => require('../measureCalendarTool.mts').applySetCalendar(draftWrap, args),
    mutating: true,
    dataModel: true,
    // Its save merges the same calendar over the model on the server as the rebase (measureCalendarTool.mts).
    rebase: true,
    core: false,
    mcp: true,
    verb: { key: 'studio_measures.act_set_calendar', en: 'Set the calendar' },
};
