import type { TranslateFn } from '@/hooks/useTranslation';
import type { Validation } from './matchValidationToStep';
import type { StepIssue } from './nodes/nodeProps';

// Only replace fixed, known diagnostics. The code, field path, blocking
// stage and any additional evidence still belong to the original record.
const listIssue: Record<string, string> = {
    ...Object.fromEntries(['filter', 'switch', 'limit', 'dedupe', 'aggregate', 'summarize', 'flatten', 'datetime', 'set']
        .map(type => [`${type}.arrayRef_missing`, 'list_source'])),
    'aggregate.field_missing': 'list_field',
    'summarize.field_missing': 'list_field',
    'flatten.level_missing': 'list_level',
};

const fixes: Record<string, [string, string]> = {
    list_source: ['Choose a source list.', 'Select a list from the trigger or an earlier step.'],
    list_field: ['Select a field in each item.', 'For example, select the email address of each contact.'],
    list_level: ['Choose which list to expand.', 'Select a list inside each item.'],
    'trigger.schedule_missing': ['Choose when to run.', 'Select a frequency and check the time zone.'],
    'trigger.schedule_cron_invalid': ['Check the timing pattern.', 'Use five fields with valid values or choose a frequency from the list.'],
    'trigger.schedule_never_fires': ['No runs are scheduled in the next year.', 'Check the day and month, including any holidays you skip.'],
    'trigger.schedule_tz_invalid': ['Choose a valid time zone.', 'Use the time zone of the people relying on this schedule.'],
    'trigger.app_event_incomplete': ['Choose an app and an event.', 'Select what should start a run in a connected app.'],
    'condition.expr_missing': ['Set a condition for this branch.', 'Select a value to check and what to compare it with.'],
    'ai_step.prompt_missing': ['Write an instruction for the AI.', 'Describe what to do with the input and what the result should contain.'],
    'approval.prompt_missing': ['Add an approval question.', 'Describe the decision the reviewer needs to make.'],
    'loop.overRef_missing': ['Select a list to repeat over.', 'Choose the list of items from a previous step.'],
    'filter.expr_missing': ['Choose which items to keep.', 'Add a condition that each item must meet.'],
    'notification.empty': ['Add a title or a message.', 'Write what the recipient should see in the notification.'],
    'integration_action.tool_missing': ['Select an action.', 'Pick the action you want to run in a connected app.'],
    'http_request.url_missing': ['Enter a destination URL.', 'Use the address of the service that should receive the request.'],
};

/** Give the canvas, step finder and editor the same actionable wording. */
export function validationText(validation: Validation | null, t: TranslateFn): Validation | null {
    if (!validation) return null;
    const translate = (record: StepIssue) => {
        const code = record.code && Object.hasOwn(listIssue, record.code) ? listIssue[record.code] : record.code;
        if (!code || !Object.hasOwn(fixes, code)) return record;
        const [message, hint] = fixes[code];
        return {
            ...record,
            message: t(`automations.issue.${code}`, message),
            hint: t(`automations.issue.${code}_hint`, hint),
        };
    };
    return { errors: validation.errors?.map(translate), warnings: validation.warnings?.map(translate) };
}
