---
title: Business rules
---

# Business rules

Use **Data → Business rules** to decide when the server should accept a change
to an app table. One rule can protect a record updated from a standard form,
a custom component, a background action or another supported write path.
[Roles and table access](./apps-data.md) still determine who may read or
change the data.

## Choose a rule

| Rule | When to use it | Example |
| --- | --- | --- |
| **Field condition** | Compare a field with a fixed value or another field on the record. | The end date must be on or after the start date. |
| **Related record** | Compare a value with a field on the linked record. | An allocation must fit within its linked budget. |
| **Total limit** | Limit a sum over all records or per group. | Allocated hours for each team must stay within its capacity. |
| **Status change** | Restrict entry into a particular status to a previous status and allowed roles. | A reviewer can move an item from Submitted to Accepted. |
| **Approval** | Require approval above a threshold and check the approved calculation before release. | A revised amount above the limit needs a new approval before release. |

A status rule guards the transition you choose. Define the other transitions
that also need protection. A rule cannot grant access to a table or field.

## Test a change before activation

1. Select **New rule**. Enter a name, choose the table and specify the
   condition. Write a refusal message that tells the user what to change.
   Keep private information about other records out of the message.
2. Under examples use fictional data. Include a permitted and a refused
   change. Check the exact boundary, a second role and the previous record
   when a decision depends on an earlier state.
3. Select **Test examples** and inspect the actual result. Choose **Save draft**
   to keep the rule and its examples for review. The previous active rules
   continue to apply.
4. Choose **Review and test**. Resolve conflicts and failed examples. Check
   the complete set of affected rules before you choose **Activate changes**.
5. The server applies active rules at the next save, including changes from
   screens that are already open. Run **Test active rules** to repeat the checks.
   Test the actual screen on a test app with the right roles, too.

**Activation affects live writes.** Publishing a screen is a separate decision.
Undoing a layout edit cannot undo an activated rule or a change to stored data.
Coordinate an activation with the people who use the app.

## Keep approvals current

When configuring an update that approves or releases a record, use the **record
ID** and **loaded record version** from the same read. If another person changes
the record in the meantime, reload it and review the current values before
trying again. An earlier approval does not cover a changed calculation.

For a total limit, test updates close to the limit from two sessions. If both
changes together would exceed the limit, the server must refuse one of them.
For several changes that have to succeed together, use a transaction. Keep
irreversible follow-up actions after the successful write. See [Logic and
steps](./apps-logic.md) and [Testing apps](./apps-tests.md).
