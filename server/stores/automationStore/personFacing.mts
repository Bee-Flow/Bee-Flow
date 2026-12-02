/**
 * Which automations a person meets as theirs.
 *
 * Cowork stores the fixed steps it makes for an item (the item's plan, a goal's check) as an automation of the item's
 * owner, so the item runs on the automation engine. Such an automation is Cowork's: it names its item in
 * `cowork_schedule_id` (migrations/automation-cowork-owned-2026-12.js), and every read that shows a person their
 * automations (the Studio list, its counts and search, the folder counts, the pickers and the builder tools that read
 * the owner's list) leaves it out with this condition. Running it, Cowork's own reads by id, its versions and the
 * restore of an earlier plan are untouched: they never went through a list.
 */

/** The SQL condition "an automation a person meets as theirs", on the automations row under `alias` ('' for none). */
export function personFacingSql(alias = 'a'): string {
    return `${alias ? `${alias}.` : ''}cowork_schedule_id IS NULL`;
}

/** The same condition on the alias `a`, the one AUTOMATION_SELECT uses. */
export const PERSON_FACING_SQL = personFacingSql('a');

/** Is this automation Cowork's own (made for one of its items), read off a mapped row? */
export function isCoworkOwned(automation: { coworkScheduleId?: string | null } | null | undefined): boolean {
    return typeof automation?.coworkScheduleId === 'string' && automation.coworkScheduleId.length > 0;
}
