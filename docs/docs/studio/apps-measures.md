---
title: Measures
---

# Measures

A measure is a number of your app that is defined once, in the data model: revenue, open orders,
the balance at the end of the month, the margin. Every chart, stat tile, saved view and AI answer
that uses it counts it the same way, so the number on the dashboard is the number the AI gives
when someone asks for it in the chat.

Measures need an app whose data lives on the Postgres engine (the default). On an app still on
SQLite a stat or chart on a measure shows a notice instead of a number until the app's data has
moved.

## Making a measure

Open **Data → Measures**. For a count, sum or average, select a table and, if needed,
a numeric field. Give the measure a name, set the format and decimal places, then preview
and save. Use the same measure in several places to keep totals and formatting consistent.

You can also ask the AI builder to define revenue as the total of paid orders by order date,
or to calculate margin as revenue minus cost. Open a measure and use **Edit** to prepare a
request about it in the assistant.

A measure is one of two kinds:

- **A measure on a table**: a count, sum, average, minimum, maximum, median, 90th percentile or
  number of different values over one table (of a field, or of a small expression over the row's
  fields), optionally only over the rows that match a rule, and optionally with a date
  field so it can be shown per day, week, month, quarter or year. A balance or a stock level uses
  **last** or **first**: the latest value per account (or per product), added up, instead of a sum
  of every value ever recorded.
- **A calculation**: arithmetic over other measures (`+ - * /`, comparisons, `CASE WHEN`,
  `coalesce`, `abs`, `round`, `greatest`, `least`), with parameters you name (a target, a tax
  rate) and their default values. A division by zero gives an empty value, not an error.

A measure may follow the links between your tables, for example "revenue per region of the
customer's country". Each step of such a path is read under the viewer's own access to that table.

## Who sees which number

A measure never shows more than the viewer may read. It counts only the rows the viewer's role may
see, and a measure that reads a field the role may not see (a salary readable by managers only) is
left out of that viewer's answer altogether; a filter on such a field is refused. The **Models**
view lists, per measure, the roles it is hidden from.

When a change of a measure makes it visible to a role that could not see it before, the builder
says so.

## Using a measure on a screen

Choose **Create report** in a table's measure group for a screen with one to three saved,
parameter-free base measures on that table. Select a breakdown and the first measure for
the chart. The cards show totals. The chart and grid show up to ten categories or the most
recent 120 months.

In **Filter the whole screen**, select up to four text, choice, date or yes/no fields.
These filters apply to the totals, chart and table together. A date column lets you
set a start and end date. For a measure report you can also offer relative periods
such as last month.

Use **Drill down in the chart** to choose a second level. For example, group revenue
by region, then by month. In **Preview**, filter to booked orders, select a region
and choose its monthly breakdown. Open the underlying rows to check a number or
search for a particular order. The viewer's permissions still apply. Clear the
selection and filters to return to the original totals.

In the inspector of a stat, a chart or a table, choose **Measures** as the source (under
**Something else**). Pick one or more measures, and what to split them by: nothing (one total) or
a date field per day, week, month, quarter or year. A stat on one measure shows its number; a chart
shows one bar or point per group with a series per measure.

Under the number or the chart you see when it was computed ("As of ..."). The answer is kept for a
short while per group of viewers who see the same rows, and is computed again as soon as one of
the tables it reads changes.

## In an AI action

On an AI generation or extraction step, select up to four app tables by name to allow
lookups. The model can receive matching rows within the viewer's access. Raw and model
tables are unavailable for these lookups. A measure is offered to the step only when
the tables it needs are allowed. A step can then ask for the measure by name and use the
same calculation as the screen.

## Export, import and older installations

Measures are part of the data model, so they travel with an export of the app and come back with
an import. An import into an installation with lower limits than yours is refused with a sentence
that names the limit. A screen that uses a measures binding needs a Bee Flow version that knows
them: an older installation refuses such an app on import (HTTP 422) instead of showing empty
screens.

## Limits

The number of measures per app, per read, the length of a path, the depth of a calculation and the
cache are settings of the installation: see `STUDIO_MEASURE_*` in
[Environment variables](../self-hosting/env.md).
