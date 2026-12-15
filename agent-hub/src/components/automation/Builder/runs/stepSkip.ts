import type { TranslateFn } from '@/hooks/useTranslation';
import type { RunStepRecord } from '@/api/queries/automation/runs';
import { skipGroupOfStep } from '@/components/shared/statusTokens';

interface SkipInfo {
    title: string;
    help: string;
}

type RecordedStep = Pick<RunStepRecord, 'status' | 'skippedReason' | 'output' | 'dataHidden'>;

export function skippedAction(step: RecordedStep): boolean {
    return step.status === 'skipped' && !step.dataHidden && step.skippedReason !== 'knowledge_write_empty'
        && skipGroupOfStep(step) === 'no_work';
}

const INFO: Record<string, (t: TranslateFn) => SkipInfo> = {
    list: t => ({
        title: t('automation_canvas.skip_list', 'Source list missing'),
        help: t('automation_canvas.skip_list_help', 'Choose a list from an earlier step or the trigger. Test that source first, then test this step again.'),
    }),
    field: t => ({
        title: t('automation_canvas.skip_field', 'Field missing'),
        help: t('automation_canvas.skip_field_help', 'Check which fields the list contains and select one of them in this step.'),
    }),
    date: t => ({
        title: t('automation_canvas.skip_date', 'Date missing'),
        help: t('automation_canvas.skip_date_help', 'Check the date field and its format in the input.'),
    }),
    column: t => ({
        title: t('automation_canvas.skip_column', 'Column unavailable'),
        help: t('automation_canvas.skip_column_help', 'Choose a column that still exists in the table.'),
    }),
    table: t => ({
        title: t('automation_canvas.skip_table', 'Table input missing'),
        help: t('automation_canvas.skip_table_help', 'Check which values the table needs and where this step gets them.'),
    }),
    knowledge: t => ({
        title: t('automation_canvas.skip_knowledge', 'Knowledge base unavailable'),
        help: t('automation_canvas.skip_knowledge_help', 'Check the selected knowledge base and your access to it.'),
    }),
    size: t => ({
        title: t('automation_canvas.skip_size', 'Text too long'),
        help: t('automation_canvas.skip_size_help', 'Shorten the text or divide it into smaller parts.'),
    }),
    email: t => ({
        title: t('automation_canvas.skip_email', 'Email not sent'),
        help: t('automation_canvas.skip_email_help', 'Check the email address and ask an administrator to check the outgoing mailbox.'),
    }),
    live: t => ({
        title: t('automation_canvas.skip_live', 'Live check failed'),
        help: t('automation_canvas.skip_live_help', 'A live run would stop here. Check the settings and permissions before publishing.'),
    }),
    sample: t => ({
        title: t('automation_canvas.skip_sample', 'Sample data only'),
        help: t('automation_canvas.skip_sample_help', 'This step needs real input. Try a sample from an earlier run to test it.'),
    }),
    unknown: t => ({
        title: t('automation_canvas.skip_unknown', 'Step skipped'),
        help: t('automation_canvas.skip_unknown_help', 'Check the step settings and the input from the previous step.'),
    }),
};

const GROUP: Record<string, string> = {
    arrayref_unresolved: 'list',
    overref_unresolved: 'list',
    table_source_unresolved: 'list',
    aggregate_field_absent: 'field',
    summarize_field_absent: 'field',
    flatten_no_match: 'field',
    datetime_unresolved_input: 'date',
    datatable_column_unknown: 'column',
    datatable_filter_unresolved: 'table',
    datatable_values_unresolved: 'table',
    knowledge_write_no_kb: 'knowledge',
    knowledge_write_refused: 'knowledge',
    kb_query_log_no_kb: 'knowledge',
    kb_query_log_unavailable: 'knowledge',
    knowledge_write_too_long: 'size',
    no_service_email: 'email',
    no_owner_email: 'email',
    not_sent: 'email',
    would_fail_live: 'live',
    synthetic_input: 'sample',
    synthetic_source: 'sample',
};

export function skipInfo(t: TranslateFn, step: RecordedStep): SkipInfo | null {
    if (!skippedAction(step)) return null;
    const key = step.skippedReason || '';
    return (Object.hasOwn(GROUP, key) ? INFO[GROUP[key]] : INFO.unknown)(t);
}
