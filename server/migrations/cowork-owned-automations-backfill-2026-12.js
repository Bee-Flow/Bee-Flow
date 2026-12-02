// @typecheck strict
/**
 * Migration: mark the automations Cowork made before an automation could name its item (2026-12).
 *
 * Cowork stores the steps it makes for an item as an automation; a new one names its item in
 * `automations.cowork_schedule_id` from the moment it is made (migrations/automation-cowork-owned-2026-12.js), so it
 * is in none of the person's lists and goes when the item goes. This marks the existing ones, but ONLY where the data
 * shows Cowork made the automation for that very item. Two kinds of proof count:
 *
 *   1. the builder session it was made in is Cowork's for that item: `created_from_chat_id` starts with
 *      `cw_<item id>_` (the planner, usecases/coworkPlanner.mts) or `cwg_<item id>_` (a goal's check,
 *      usecases/coworkGoalPlanner.mts). This covers earlier plans of the item too, not only the current one;
 *   2. it is the item's plan and was made from a Cowork template when the item was: the item points at it, it was made
 *      after the item, and its first version says "created from template" with the id of a Cowork template (a row of
 *      cowork_templates, or a `package:` id; usecases/coworkTemplates.mts, coworkPackages.mts).
 *
 * And in both cases its owner has not made it their own: same owner as the item, not in the trash, never switched on
 * or published, not filed into a project, not shared, not run from an app button, and no other item uses it as its
 * plan or its goal's check. A row that fails any of these stays an ordinary automation, visible as before.
 *
 * What the data cannot tell apart stays visible too: the copy a hand-over made for the new owner (it carries no mark of
 * Cowork), and a plan made from a template that was deleted since. An automation a person chose as an item's steps
 * themselves ("chose existing steps") carries neither proof and is never marked.
 *
 * Idempotent: only rows with cowork_schedule_id IS NULL are looked at. On a fresh install (no such tables yet) it has
 * nothing to do.
 */

const { getOne, getAll } = require('../db');

/** @param {string} table */
async function hasTable(table) {
    const row = await getOne('SELECT to_regclass($1) IS NOT NULL AS ok', [`public.${table}`]);
    return !!row?.ok;
}

/**
 * The conditions under which an automation is still as Cowork made it, for the automation `a` of the item `s`.
 * @param {{ goals: boolean, shares: boolean, usage: boolean }} have
 */
function untouchedSql(have) {
    return [
        'a.cowork_schedule_id IS NULL',
        'a.user_id = s.user_id',
        "COALESCE(a.kind, 'automation') = 'automation'",
        'a.deleted_at IS NULL',
        'a.project_id IS NULL',
        'COALESCE(a.is_active, FALSE) = FALSE',
        'a.live_version IS NULL',
        'NOT EXISTS (SELECT 1 FROM cowork_schedules o WHERE o.id <> s.id AND o.plan_automation_id = a.id)',
        ...(have.goals ? ['NOT EXISTS (SELECT 1 FROM cowork_goals g WHERE g.schedule_id <> s.id AND g.check_automation_id = a.id)'] : []),
        ...(have.shares ? ['NOT EXISTS (SELECT 1 FROM automation_shares sh WHERE sh.automation_id = a.id)'] : []),
        ...(have.usage ? ['NOT EXISTS (SELECT 1 FROM automation_usage u WHERE u.automation_id = a.id)'] : []),
    ].join('\n       AND ');
}

/** Proof 1: made in a builder session of Cowork's for this item. */
const BY_SESSION = `(starts_with(a.created_from_chat_id, 'cw_' || s.id || '_') OR starts_with(a.created_from_chat_id, 'cwg_' || s.id || '_'))`;

/**
 * Proof 2: the item's plan, made from a Cowork template after the item was.
 * @param {boolean} templates cowork_templates exists
 */
function byTemplateSql(templates) {
    const templateId = `v.description_json->0->'params'->>'templateId'`;
    const known = templates
        ? `(${templateId} IN (SELECT t.id FROM cowork_templates t) OR starts_with(${templateId}, 'package:'))`
        : `starts_with(${templateId}, 'package:')`;
    return `(s.plan_automation_id = a.id AND a.created_from_chat_id IS NULL AND a.created_at >= s.created_at
        AND EXISTS (SELECT 1 FROM automation_versions v WHERE v.automation_id = a.id AND v.version = 1
                       AND v.description_json->0->>'code' = 'created_from_template' AND ${known}))`;
}

async function up() {
    if (!(await hasTable('automations')) || !(await hasTable('cowork_schedules'))) {
        console.log('[Migration] cowork-owned-automations-backfill-2026-12: no automation or Cowork tables yet, nothing to mark');
        return { marked: 0 };
    }
    // The column comes from the automation store's ladder; this may run first.
    await require('./automation-cowork-owned-2026-12').up();
    const have = { goals: await hasTable('cowork_goals'), shares: await hasTable('automation_shares'), usage: await hasTable('automation_usage') };
    const templates = await hasTable('cowork_templates');
    // One item per automation: proof 1 names its item, and proof 2 holds for one item only, since no other item may use it.
    const rows = await getAll(
        `UPDATE automations a SET cowork_schedule_id = s.id
           FROM cowork_schedules s
          WHERE (${BY_SESSION} OR ${byTemplateSql(templates)})
            AND ${untouchedSql(have)}
         RETURNING a.id`,
    );
    console.log(`[Migration] cowork-owned-automations-backfill-2026-12: ${rows.length} automation(s) marked as Cowork's`);
    return { marked: rows.length };
}

module.exports = { up };

if (require.main === module) {
    up().then(() => process.exit(0)).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
