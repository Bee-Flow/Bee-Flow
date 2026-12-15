---
title: Analysis in apps
---

# Analysis in apps

Use **Data → Analysis** to forecast demand, estimate costs, review unusual values or
calculate a plan. The calculations run on the Bee Flow server and need no model
provider. The optional AI builder can design a screen around them using the
organisation's configured AI service.

An app that saves an analysis action or results component needs App Studio schema
version 6. Upgrade older installations before importing it. Previewing a calculation
leaves the app's stored version unchanged.

## Ask the assistant to set it up

Tell the app assistant what decision the app should support. For example, “Predict
the cost of a new job from past quotes. Let the planner enter hours and distance.
Warn if an estimate falls outside our experience.” The assistant can inspect the
schema, check the calculation, build a form and show its results in the draft.
It can also write a custom screen around the same calculation. Specify the business
goal, such as highest annual benefit within budget, if several choices make sense.

Already in **Data → Analysis**? Choose **Set up with AI**. The editor prepares a
request using the table key, column keys and settings. It leaves out preview rows,
filter values, the starting point, the budget and scenario values. Edit and send
the request when ready. The assistant uses the configured model when you send it.
Review the draft and test it as the intended role before publishing.

## Put an analysis on a screen

1. Open the screen you want to use. Under **Data → Analysis**, choose a calculation
   and an app table or [warehouse model](./apps-warehouse.md).
2. Pick the columns by name. Use **Filter rows** to narrow the selection before
   the calculation, for example to a single product or region.
3. Choose **Run analysis** and review the result. Changing an input clears the preview.
4. Choose a destination or create a new signed-in screen. For an interactive
   prediction or budget, enable the option to let app users enter values.
5. Choose **Add to screen**. The editor adds a button or form and an **Analysis results**
   component in one change. Test the action in **Preview**. To change the action,
   open [Logic](./apps-logic.md) and edit its settings.

The app saves the mappings, filter and any fixed input values. Keep confidential values
out of these settings. The preview rows stay out of the definition. Each click
reads the table again with the signed-in user's row and column permissions. Two users
can see different results. A selection that exceeds 5,000 rows or the installation's
lower query limit is refused. Filter the selection or prepare a model first.
Raw warehouse tables and anonymous runs are excluded.

## Forecast

For monthly demand, select an order date, quantity, **Month** and **Sum**. Choose
1–36 periods ahead. Supply at least six observed periods. Dates are grouped in UTC
and weeks begin on Monday. Check the last period is complete. A partially recorded
month counts as a month. Only fill a missing period with zero if it truly had no activity.

Automatic selection compares the last value, a recent average, a linear trend and,
with enough history, a repeated seasonal pattern. A cycle is 7 days, 52 weeks or
12 months. A seasonal forecast needs two cycles. The chart shows up to 60 historical
periods and uses a dashed line for the forecast.

The mean absolute error is the average size of past one-period prediction errors
in the same units as the value. The baseline uses the previous period. The model
is selected on these comparisons, which cover up to 12 past periods. This score
can be optimistic, especially for longer forecast horizons.

## Predict a value

To estimate job cost, use actual cost as the target and hours and distance as
inputs. Pick 1–8 numeric inputs known at decision time. Avoid columns derived
from the answer. Supply at least 10 examples with known outcomes and at least
three per input. The calculation fits a linear model with ridge regularisation
on each run. It estimates up to 100 missing outcomes, or one scenario using
**New inputs**. It leaves the original rows unchanged.

Five-fold validation tests on examples left out of each fit and compares the
error to predicting the training average. A warning marks inputs outside the
observed range. Review errors and exceptional cases before using estimates in decisions.

## Detect anomalies

For an invoice review, select the amount, an invoice label and, optionally,
a supplier. Each group needs at least five numeric values. The result counts
skipped blanks and small groups and shows up to 100 flagged rows with the median
and expected range. Begin with the default threshold of 3.5. Raise it to flag fewer values.

The threshold multiplies a robust estimate of spread based on the median
absolute deviation. When that is zero the calculation tries the interquartile
range. If both are zero, any difference from the median is flagged. A flag
prompts review and does not establish an error.

## Optimize

| Goal | One row per | Result and limits |
| --- | --- | --- |
| Allocate a budget | Unique item with cost and benefit | Highest total benefit within budget, each item at most once. Up to 250 items. Large combinations may need coarser cost units. |
| Assign tasks | Allowed task and resource pair with cost | Most assignments, then lowest total cost. At most one task per resource. Up to 100 tasks and 100 resources. Unassigned tasks are listed. |
| Plan a round trip | Unique stop with latitude and longitude in degrees | Shortest closed tour of 2–14 stops, starting at the exact label you enter. Distances are great-circle kilometres. Roads, traffic, travel times and time windows are excluded. |

Use non-negative costs, benefits and budgets with at most two decimals.
A plan is a proposal. Add a separate, authorised action to apply an approved decision.

## Custom screens and actions

The AI builder can create its own [interactive screens](./apps-code.md).
Ask it for a planner with a budget input, a list of selected projects and a review
step. The local action kinds are `forecast`, `predict`, `detect_anomalies` and
`optimize`. Bind the source to table records without paging, or supply an array of
objects. Client-supplied rows are scenario data and should never establish authority.

A sequence can set a `resultVar` and use `vars.<name>` in the next step. A custom
event with `returns: true` can return that object with `resultShape: { type: "json" }`.
For example, bind the budget's `capacity` to `value.budget` or the prediction's
`scenario` to `value.inputs` to use the visitor's inputs. The result includes
`inputCount` and `rows`. Use a mock answer in [saved app tests](./apps-tests.md).
The built-in results component renders on the web.

When an owner configures an [unattended run](./apps-server-runs.md), it uses the
owner's identity. Check who can see any reports or records that later steps create.

## Set up the analysis through MCP

A platform administrator can enable [Studio MCP](./apps-mcp.md) under **Admin → Server → MCP access**.
The app owner needs the Studio entitlement, app management permission and the
corresponding MCP scope. Start with `studio_list_apps` and `app_get_data_model`.
For a read-only check call `app_preview_analysis` with these example arguments,
substituting your app ID, table key and column keys.

```json
{
  "appId": "<app id>",
  "tableId": "quotes",
  "analysis": { "kind": "predict", "valueField": "cost", "features": ["hours", "distance"] }
}
```

The tool returns the mapping and numerical diagnostics. It excludes source rows
and individual estimates. A complete training table can be validated even if
there are no missing outcomes. The assistant respects AI masking on selected
fields and filters. When a table or field is ambiguous, inspect the schema
and choose the intended key.

With write access, pass the same arguments to `app_add_analysis` plus a `title`
and `dynamicInput: true`. For a standard screen the tool creates the inputs, the
action and its output. Supply `screenId` to target a specific signed-in page.
For budget optimization, omit `capacity` and provide a `budgetLabel` for the
app's input. A repeat of the same request reuses the panel while it is intact.

Use the returned `actionId` with `app_run_action`, `dryRun: true` and `scope.form`
keyed by the returned `inputs[].name`. The action report can contain individual
results. Use the preview tool when you only need diagnostics. For a custom screen,
pass `output: "event"` instead of a screen ID. Bind the returned action to an
event that returns a result. Test an interactive event with
`scope.value.inputs` keyed by feature, or `scope.value.budget` for a budget.
Check the draft with `app_finalize`. Adding an analysis leaves the data and the
published app unchanged.
