import type { GoLiveLine, GoLiveView } from './goLiveApi';

/** The group a line belongs to, by its kind: the key of the group's heading. */
const GROUP_OF: Readonly<Record<string, string>> = Object.freeze({
    screen_reached: 'group_screens', action_reached: 'group_actions', screen_lost: 'group_lost', action_lost: 'group_lost',
    table_wider: 'group_tables', table_narrower: 'group_tables', column_visible: 'group_fields', column_hidden: 'group_fields',
    column_writable: 'group_fields', role_mapping_changed: 'group_roles', effect_added: 'group_effects',
    trigger_armed: 'group_triggers', trigger_disarmed: 'group_triggers', measure_visible: 'group_measures',
    name_removed: 'group_removed', live_reads_field: 'group_live', live_field_type: 'group_live', live_field_rule: 'group_live',
    tests_red: 'group_tests', tests_not_run: 'group_tests', tests_running: 'group_tests', tests_infra: 'group_tests',
    test_removed: 'group_tests', model_change: 'group_model', public_unreadable: 'group_tables',
    scan_warning: 'group_speed', scan_warning_recipe: 'group_speed', scan_warning_measure: 'group_speed', untested_recipe: 'group_tests', untested_measure: 'group_tests', first_publication: 'group_first', build_red: 'group_build', build_stale: 'group_build', build_missing: 'group_build',
});
export const GROUP_WORDS: Readonly<Record<string, string>> = Object.freeze({
    group_screens: 'New screens someone can open', group_actions: 'New actions someone can run', group_lost: 'Access that is lost',
    group_tables: 'Access to tables', group_fields: 'Access to fields', group_roles: 'Who gets which role',
    group_effects: 'New effects of actions', group_triggers: 'Actions that run by themselves', group_measures: 'Measures',
    group_removed: 'Gone since the last publication', group_live: 'Fields the live version reads', group_tests: 'Tests',
    group_model: 'Data model changes', group_speed: 'Speed', group_first: 'First publication', group_build: 'App code',
    group_other: 'Other changes',
});

export type LineGroup = { group: string; lines: GoLiveLine[] };

/** The lines per kind, in the order the check gives them. */
export function groupLines(lines: GoLiveLine[]): LineGroup[] {
    const out: LineGroup[] = [];
    for (const line of lines) {
        const group = Object.hasOwn(GROUP_OF, line.code) ? GROUP_OF[line.code] : 'group_other';
        const found = out.find((g) => g.group === group);
        if (found) found.lines.push(line); else out.push({ group, lines: [line] });
    }
    return out;
}

/** The blocked verdict repeats the first fix. Keep all other checks visible and leave the
 * original lines intact for the publication gate. */
export function checkDetails(view: GoLiveView, visual: boolean, componentAlert?: boolean, audienceBlocked?: boolean) {
    const componentFix = (line?: GoLiveLine) => visual && line?.need === 'fix' && GROUP_OF[line.code] === 'group_build';
    const repeatsFix = componentFix(view.lines.find(line => line.need === 'fix'));
    const invitesPublication = view.outcome === 'pass' || view.outcome === 'wait';
    return {
        showVerdict: !repeatsFix && !(invitesPublication && (audienceBlocked || componentAlert)),
        lines: componentAlert ? view.lines.filter(line => !componentFix(line)) : view.lines,
    };
}
