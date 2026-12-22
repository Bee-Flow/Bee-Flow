import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { describeAppToolCall } from './appToolCallDisplay';
import type { AppToolCall, AppToolCallRow } from './appToolCallDisplay';
import { plainLine } from './conversationCopy';

export function callsOf(raw: unknown): AppToolCall[] {
    return Array.isArray(raw) ? raw.filter(c => c && typeof c.name === 'string') : [];
}

// Facts that do not appear in the canvas diff, such as a new table or sample rows.
// An explicit list keeps new tools, their names and their arguments out of the conversation.
const DATA_CHANGES = new Set([
    'app_upsert_table', 'app_link_datatable', 'app_seed_records', 'app_remove_table', 'app_upsert_dataset',
    'app_set_roles', 'app_set_public_access', 'app_update_records', 'app_remove_dataset', 'app_upsert_measure',
    'app_upsert_source', 'app_remove_source', 'app_remove_measure', 'app_set_mailbox_import', 'app_set_record_trigger',
    'app_set_recipe', 'app_set_trigger', 'app_remove_trigger', 'app_set_calendar', 'app_business_rules',
]);

const STAGES: [string[], (t: TranslateFn) => string][] = [
    [['app_screenshot'], t => t('studio_conversation.preview_screen', 'Checking how the screen looks…')],
    [['app_code_render'], t => t('studio_conversation.preview_controls', 'Trying out the controls…')],
    [['app_code_build'], t => t('studio_conversation.check_build', 'Checking that the app can start…')],
    [['app_code_screen', 'app_add_screen', 'app_update_screen'], t => t('studio_conversation.edit_screen', 'Setting up the screen…')],
    [['app_add_components', 'app_add_section', 'app_update_section', 'app_move_section'], t => t('studio_conversation.edit_layout', 'Arranging the screen layout…')],
    [['app_code_component', 'app_update_component'], t => t('studio_conversation.edit_part', 'Updating part of the screen…')],
    [['app_code_write', 'app_code_edit'], t => t('studio_conversation.edit_behavior', 'Adjusting how the app works…')],
    [['app_query_data'], t => t('studio_conversation.read_data', 'Looking up data for the app…')],
    [['app_seed_records', 'app_update_records'], t => t('studio_conversation.edit_rows', 'Updating records…')],
    [['app_upsert_test', 'app_save_test'], t => t('studio_conversation.prepare_test', 'Preparing a check for the app…')],
    [['app_reorder_screens', 'app_set_shell', 'app_set_nav_groups'], t => t('studio_conversation.edit_menu', 'Updating the menu…')],
    [['app_run_tests', 'app_dry_run'], t => t('studio_conversation.check', 'Checking how the app works…')],
    [['app_plan_team', 'app_set_plan', 'app_ask_questions', 'app_propose_plan'], t => t('studio_conversation.plan', 'Preparing a plan…')],
];

/** No model text or synthetic completion percentage. Use the actual stage of the current turn. */
export function progressLabel(name: string | null | undefined, t: TranslateFn) {
    if (!name) return t('studio_conversation.review', 'Reviewing your request…');
    const stage = STAGES.find(([tools]) => tools.includes(name));
    if (stage) return stage[1](t);
    if (DATA_CHANGES.has(name)) return t('studio_conversation.data', 'Updating your data…');
    if (name === 'app_finalize') return t('studio_conversation.finish', 'Finishing up…');
    if (name === 'app_code_list' || name === 'app_code_read' || name === 'app_code_types') return t('studio_conversation.inspect', 'Reviewing the app…');
    if (name.startsWith('app_code_')) return t('studio_conversation.canvas_updating', 'Updating the app…');
    if (name.startsWith('app_get_') || name.startsWith('app_inspect_') || name.startsWith('app_list_')) {
        return t('studio_conversation.inspect', 'Reviewing the app…');
    }
    return t('studio_conversation.working', 'Working on your request…');
}

export interface ResultNote { title: string; detail: string }

function visibleNames(row: AppToolCallRow) {
    return row.added.map(item => plainLine(item.title)).filter(Boolean);
}

/** A temporary failure is feedback for the assistant. A server-written
 * explanation or a discarded change is a decision the person should see. */
export function provisionalIssue(call: AppToolCall | undefined) {
    return call?.ok === false && !call.discarded && !call.corrected && !call.errorSaid;
}

function deferIssue(call: AppToolCall, running: boolean) {
    return provisionalIssue(call) && (running || call.name !== 'app_code_render');
}

function refusal(row: AppToolCallRow, t: TranslateFn) {
    const fallback = t('studio_conversation.skipped', 'The assistant couldn’t apply part of your request.');
    return plainLine(row.error) || fallback;
}

export function activitySummary(calls: AppToolCall[], definition: AppDefinition | null | undefined, t: TranslateFn, running = false) {
    const issues = new Set<string>();
    const notes = new Map<string, ResultNote>();
    const names = new Set<string>();
    let corrected = false;
    let discarded = false;
    let pending = false;
    for (const call of calls) {
        if (call.ok === false) {
            if (deferIssue(call, running)) { pending = true; continue; }
            const row = describeAppToolCall(call, t, definition);
            if (row.status === 'corrected') { corrected = true; continue; }
            if (row.status === 'discarded') discarded = true;
            issues.add(refusal(row, t));
        } else if (call.name && DATA_CHANGES.has(call.name)) {
            const row = describeAppToolCall(call, t, definition);
            const detail = plainLine(row.detail);
            notes.set(row.title + '\n' + detail, { title: row.title, detail });
        } else if (call.added?.length) {
            for (const name of visibleNames(describeAppToolCall(call, t, definition))) names.add(name);
        }
    }
    if (pending && !running && !issues.size) issues.add(t('studio_conversation.skipped', 'The assistant couldn’t apply part of your request.'));
    return { issues: [...issues], discarded, corrected, notes: [...notes.values()], names: [...names] };
}
