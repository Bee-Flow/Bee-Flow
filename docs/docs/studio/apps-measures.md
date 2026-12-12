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

Ask the AI builder, in plain words: "revenue is the total of the amount of paid orders, per order
date", or "the margin is revenue minus cost". The builder writes the measure into the data model,
checks it against your tables and can read it for you to show the number. You can change one the same
way: open it in the **Models** view and click **Edit**; the chat opens with that measure as the
subject of your request.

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

In the inspector of a stat, a chart or a table, choose **Measures** as the source (under
**Something else**). Pick one or more measures, and what to split them by: nothing (one total) or
a date field per day, week, month, quarter or year. A stat on one measure shows its number; a chart
shows one bar or point per group with a series per measure.

Under the number or the chart you see when it was computed ("As of ..."). The answer is kept for a
short while per group of viewers who see the same rows, and is computed again as soon as one of
the tables it reads changes.

## In the AI chat of an app

The AI's table lookup offers the app's measures by name. When someone asks "what was the revenue
in March", it reads the measure instead of adding up rows itself, so it gives the number the
screens show, under the same access.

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
