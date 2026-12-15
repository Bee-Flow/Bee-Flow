import type { AppEventConfig, TFn } from './nodeProps';

// A screen-share-safe overview. The editor has the full filter. Never put
// addresses, paths or provider-defined keys in the canvas, even on hover.
type Label = (t: TFn) => string;
const categories: [string[], Label][] = [
    [['from', 'fromContains'], t => t('automation_canvas.filter_sender', 'Sender')],
    [['to', 'cc'], t => t('automation_canvas.filter_recipient', 'Recipient')],
    [['subjectContains', 'subjectRegex'], t => t('automation_canvas.filter_subject', 'Subject')],
    [['hasAttachment'], t => t('automation_canvas.filter_attachment', 'Has attachment')],
    [['maxAgeMinutes'], t => t('automation_canvas.filter_age', 'Age')],
    [['labelId', 'labelIds', 'excludeLabelIds', 'tagId', 'tags', 'tagIncludes'], t => t('automation_canvas.filter_tag', 'Label')],
    [['calendarId'], t => t('automation_canvas.filter_calendar', 'Calendar')],
    [['attendeeEmailContains'], t => t('automation_canvas.filter_attendee', 'Attendee')],
    [['leadMinutes'], t => t('automation_canvas.filter_timing', 'Start time')],
    [['sheet', 'spreadsheetId', 'range'], t => t('automation_canvas.filter_sheet', 'Sheet')],
    [['folderId', 'inFolder'], t => t('automation_canvas.filter_folder', 'Folder')],
    [['mimeType', 'extension'], t => t('automation_canvas.filter_filetype', 'File type')],
    [['nameContains', 'objectNameContains'], t => t('automation_canvas.filter_name', 'Name')],
    [['actorEquals', 'resolvedBy', 'submittedByEquals'], t => t('automation_canvas.filter_actor', 'Actor')],
    [['kindEquals', 'type', 'categoryEquals', 'app'], t => t('automation_canvas.filter_category', 'Category')],
    [['accountId', 'mailboxId', 'mailbox', 'inboxId'], t => t('automation_canvas.filter_mailbox', 'Mailbox')],
    [['formHash', 'formId'], t => t('automation_canvas.filter_form', 'Form')],
    [['titleContains'], t => t('automation_canvas.filter_title', 'Title')],
    [['tableId'], t => t('automation_canvas.filter_table', 'Table')],
    [['columnId'], t => t('automation_canvas.filter_column', 'Column')],
    [['valueEquals', 'valueContains'], t => t('automation_canvas.filter_value', 'Value')],
    [['reprocessed'], t => t('automation_canvas.filter_processing', 'Processing')],
    [['excludeFromSelf', 'excludeOwnUploads'], t => t('automation_canvas.filter_not_me', 'Exclude me')],
];
const labelByKey = new Map(categories.flatMap(([keys, label]) => keys.map(key => [key, label] as const)));

function active(key: string, value: unknown, config: AppEventConfig) {
    if (value == null || value === '' || key === 'includeColleagues') return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (value !== false) return true;
    // Explicit "without attachments" in Nextcloud Mail and "first time"
    // in transcript filters are real conditions, unlike cleared switches.
    return key === 'reprocessed' || (key === 'hasAttachment' && config.provider === 'nextcloud' && config.event === 'mail.new');
}

export function eventFilterSummary(config: AppEventConfig | null | undefined, t: TFn) {
    if (!config?.filter) return null;
    const colleagues = config.provider === 'nextcloud' && config.filter.includeColleagues === true
        ? t('automation_canvas.filter_colleagues', 'Colleagues') : null;
    const labels: string[] = [];
    for (const [key, value] of Object.entries(config.filter)) {
        if (!active(key, value, config)) continue;
        const label = key === 'hasAttachment' && value === false
            ? t('automation_canvas.filter_no_attachment', 'No attachment')
            : labelByKey.get(key)?.(t) || t('automations.overview.filter', 'Filter');
        labels.push(label);
    }
    if (!labels.length) return colleagues ? { label: colleagues, title: colleagues } : null;
    const label = labels.length > 1 ? t('automation_canvas.filter_count', '{n} filters', { n: labels.length }) : labels[0];
    const title = [...new Set([colleagues, ...labels].filter(Boolean))].join(' · ');
    return { label, title };
}
