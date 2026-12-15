/**
 * What the palette and the inspector call a component type, and the line that says what it is
 * for, in the person's language. The catalog's label is English and its description is written
 * for the AI builder ("Wire its onClick to an action"), so neither is what a person reads. A
 * type the catalog gains later without a line here shows its catalog label and no description
 * (componentTypeText.test.ts holds this list level with the catalog).
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { getComponentEntry } from '../runtime/componentRegistry';

type Text = readonly [string, string];

const TYPES: Record<string, readonly [Text, Text]> = {
    heading: [['studio_editor.components.heading.label', 'Heading'], ['studio_editor.components.heading.description', 'A title for a screen or a part of it.']],
    text: [['studio_editor.components.text.label', 'Text'], ['studio_editor.components.text.description', 'A paragraph of text.']],
    button: [['studio_editor.components.button.label', 'Button'], ['studio_editor.components.button.description', 'A button people click to start an action.']],
    image: [['studio_editor.components.image.label', 'Image'], ['studio_editor.components.image.description', 'A picture, such as a logo or a photo.']],
    file_preview: [['studio_editor.components.file_preview.label', 'File preview'], ['studio_editor.components.file_preview.description', 'Shows a file, such as a PDF or an image, on the screen.']],
    pdf_compare: [['studio_editor.components.pdf_compare.label', 'PDF compare'], ['studio_editor.components.pdf_compare.description', 'Shows two PDF files side by side to compare them.']],
    browser_view: [['studio_editor.components.browser_view.label', 'Live browser'], ['studio_editor.components.browser_view.description', 'Shows a web page that the app opens and reads live.']],
    divider: [['studio_editor.components.divider.label', 'Divider'], ['studio_editor.components.divider.description', 'A line that separates two parts of a screen.']],
    spacer: [['studio_editor.components.spacer.label', 'Spacer'], ['studio_editor.components.spacer.description', 'Empty space between two parts of a screen.']],
    callout: [['studio_editor.components.callout.label', 'Callout'], ['studio_editor.components.callout.description', 'A highlighted note, tip or warning.']],
    stat: [['studio_editor.components.stat.label', 'Stat'], ['studio_editor.components.stat.description', 'One number that stands out, such as a total or a count.']],
    keyValue: [['studio_editor.components.keyValue.label', 'Key–value'], ['studio_editor.components.keyValue.description', 'Names with their values, such as the details of a record.']],
    table: [['studio_editor.components.table.label', 'Table'], ['studio_editor.components.table.description', 'Rows and columns from a table of your app.']],
    list: [['studio_editor.components.list.label', 'List'], ['studio_editor.components.list.description', 'A list of records, one line each.']],
    approval_list: [['studio_editor.components.approval_list.label', 'Approvals'], ['studio_editor.components.approval_list.description', 'Requests that wait for someone to approve or reject them.']],
    card: [['studio_editor.components.card.label', 'Card'], ['studio_editor.components.card.description', 'A box that groups components together.']],
    form: [['studio_editor.components.form.label', 'Form'], ['studio_editor.components.form.description', 'A form people fill in to add or change a record.']],
    input_text: [['studio_editor.components.input_text.label', 'Text input'], ['studio_editor.components.input_text.description', 'A field for a short piece of text.']],
    input_textarea: [['studio_editor.components.input_textarea.label', 'Text area'], ['studio_editor.components.input_textarea.description', 'A field for a longer text over several lines.']],
    input_number: [['studio_editor.components.input_number.label', 'Number input'], ['studio_editor.components.input_number.description', 'A field for a number.']],
    input_select: [['studio_editor.components.input_select.label', 'Select'], ['studio_editor.components.input_select.description', 'A list to choose one option from.']],
    input_checkbox: [['studio_editor.components.input_checkbox.label', 'Checkbox'], ['studio_editor.components.input_checkbox.description', 'A box to tick for yes or no.']],
    input_date: [['studio_editor.components.input_date.label', 'Date picker'], ['studio_editor.components.input_date.description', 'A field to pick a date.']],
    data_grid: [['studio_editor.components.data_grid.label', 'Data grid'], ['studio_editor.components.data_grid.description', 'A table people can sort, filter and edit.']],
    chart: [['studio_editor.components.chart.label', 'Chart'], ['studio_editor.components.chart.description', 'A chart that shows numbers as bars, lines or a pie.']],
    pivot: [['studio_editor.components.pivot.label', 'Pivot table'], ['studio_editor.components.pivot.description', 'A table that totals numbers by two groupings.']],
    input_file: [['studio_editor.components.input_file.label', 'File upload'], ['studio_editor.components.input_file.description', 'A field to upload a file.']],
    input_dataset: [['studio_editor.components.input_dataset.label', 'Dataset upload'], ['studio_editor.components.input_dataset.description', 'A field to upload a spreadsheet and read its rows.']],
    input_richtext: [['studio_editor.components.input_richtext.label', 'Rich text'], ['studio_editor.components.input_richtext.description', 'A field for text with bold, lists and links.']],
    input_html: [['studio_editor.components.input_html.label', 'Formatted text (HTML)'], ['studio_editor.components.input_html.description', 'A field for formatted text, kept as HTML.']],
    input_datetime: [['studio_editor.components.input_datetime.label', 'Date & time'], ['studio_editor.components.input_datetime.description', 'A field to pick a date and a time.']],
    input_relation: [['studio_editor.components.input_relation.label', 'Relation'], ['studio_editor.components.input_relation.description', 'A field to pick a record from another table.']],
    input_person: [['studio_editor.components.input_person.label', 'Person'], ['studio_editor.components.input_person.description', 'A field to pick a person from your organisation.']],
    input_multiselect: [['studio_editor.components.input_multiselect.label', 'Multi-select'], ['studio_editor.components.input_multiselect.description', 'A list to choose several options from.']],
    tabs: [['studio_editor.components.tabs.label', 'Tabs'], ['studio_editor.components.tabs.description', 'Tabs that show one part of a screen at a time.']],
    tab: [['studio_editor.components.tab.label', 'Tab'], ['studio_editor.components.tab.description', 'One tab inside a set of tabs.']],
    modal: [['studio_editor.components.modal.label', 'Modal'], ['studio_editor.components.modal.description', 'A window that opens over the screen.']],
    repeater: [['studio_editor.components.repeater.label', 'Repeater'], ['studio_editor.components.repeater.description', 'Repeats the same components for every record.']],
    container: [['studio_editor.components.container.label', 'Container'], ['studio_editor.components.container.description', 'A plain box to group and arrange components.']],
    pane: [['studio_editor.components.pane.label', 'Pane'], ['studio_editor.components.pane.description', 'A side panel next to the main part of a screen.']],
    page_header: [['studio_editor.components.page_header.label', 'Page header'], ['studio_editor.components.page_header.description', 'The top of a screen, with its title and buttons.']],
    markdown: [['studio_editor.components.markdown.label', 'Markdown'], ['studio_editor.components.markdown.description', 'Text with headings, lists and links.']],
    badge_list: [['studio_editor.components.badge_list.label', 'Badge list'], ['studio_editor.components.badge_list.description', 'Small labels, such as tags or statuses.']],
    progress: [['studio_editor.components.progress.label', 'Progress'], ['studio_editor.components.progress.description', 'A bar that shows how far something is.']],
    stepper: [['studio_editor.components.stepper.label', 'Stepper'], ['studio_editor.components.stepper.description', 'The steps of a process, with the current one marked.']],
    file_gallery: [['studio_editor.components.file_gallery.label', 'File gallery'], ['studio_editor.components.file_gallery.description', 'The files of a record, as tiles.']],
    connector_status: [['studio_editor.components.connector_status.label', 'Connection status'], ['studio_editor.components.connector_status.description', 'Shows whether a connection to another service works.']],
    timeline: [['studio_editor.components.timeline.label', 'Timeline'], ['studio_editor.components.timeline.description', 'Events in the order they happened.']],
    message_thread: [['studio_editor.components.message_thread.label', 'Message thread'], ['studio_editor.components.message_thread.description', 'A conversation of messages, such as mail.']],
    record_detail: [['studio_editor.components.record_detail.label', 'Record detail'], ['studio_editor.components.record_detail.description', 'All details of one record.']],
    filter_bar: [['studio_editor.components.filter_bar.label', 'Filter bar'], ['studio_editor.components.filter_bar.description', 'Filters people use to narrow down a list or a table.']],
    kanban: [['studio_editor.components.kanban.label', 'Kanban'], ['studio_editor.components.kanban.description', 'Cards in columns, moved from one status to the next.']],
    calendar: [['studio_editor.components.calendar.label', 'Calendar'], ['studio_editor.components.calendar.description', 'Records on a calendar by their date.']],
    ai_chat: [['studio_editor.components.ai_chat.label', 'AI chat'], ['studio_editor.components.ai_chat.description', 'A chat where people ask the AI questions.']],
    document_viewer: [['studio_editor.components.document_viewer.label', 'Document'], ['studio_editor.components.document_viewer.description', 'Shows one of your documents.']],
    document_compare: [['studio_editor.components.document_compare.label', 'Document compare'], ['studio_editor.components.document_compare.description', 'Shows what changed between two versions of a document.']],
    input_document: [['studio_editor.components.input_document.label', 'Document picker'], ['studio_editor.components.input_document.description', 'A field to pick a document.']],
    accordion: [['studio_editor.components.accordion.label', 'Accordion'], ['studio_editor.components.accordion.description', 'Parts that fold open and closed.']],
    avatar: [['studio_editor.components.avatar.label', 'Avatar'], ['studio_editor.components.avatar.description', 'A round picture or the initials of a person.']],
    carousel: [['studio_editor.components.carousel.label', 'Carousel'], ['studio_editor.components.carousel.description', 'Slides that people browse one at a time.']],
    code_component: [['studio_editor.components.code_component.label', 'Code component'], ['studio_editor.components.code_component.description', 'A component written in code.']],
    custom_block: [['studio_editor.components.custom_block.label', 'Custom block'], ['studio_editor.components.custom_block.description', 'A block built for this app.']],
    file_dropzone: [['studio_files.picker', 'Local file picker'], ['studio_files.picker_help', 'Select files and folders for processing on this device.']],
    file_batch_queue: [['studio_files.workspace', 'File queue'], ['studio_files.queue_help', 'Search, select, cancel and retry files in a batch.']],
    pdf_redaction_editor: [['studio_files.editor', 'PDF redaction editor'], ['studio_files.editor_help', 'Review and erase marked areas in PDFs, including scans.']],
    analysis_result: [['studio_analysis.component', 'Analysis results'], ['studio_analysis.component_help', 'Shows a forecast, predicted values, unusual values or a recommended plan.']],
    gauge: [['studio_editor.components.gauge.label', 'Gauge'], ['studio_editor.components.gauge.description', 'A dial that shows a number against a goal.']],
    radio: [['studio_editor.components.radio.label', 'Radio group'], ['studio_editor.components.radio.description', 'Options to choose one from, all visible at once.']],
    rating: [['studio_editor.components.rating.label', 'Rating'], ['studio_editor.components.rating.description', 'Stars to give a score.']],
    react_block: [['studio_editor.components.react_block.label', 'React block'], ['studio_editor.components.react_block.description', 'A block written in code for this app.']],
    slider: [['studio_editor.components.slider.label', 'Slider'], ['studio_editor.components.slider.description', 'A slider to choose a number.']],
    switch: [['studio_editor.components.switch.label', 'Switch'], ['studio_editor.components.switch.description', 'A switch to turn something on or off.']],
    resource_planner: [['studio_operations.planner', 'Resource planner'], ['studio_operations.planner_desc', 'Schedule work by day and resource, with capacity warnings.']],
    estimate_sheet: [['studio_operations.estimate', 'Estimate'], ['studio_operations.estimate_desc', 'Group line items, edit quantities and calculate costs.']],
    work_queue: [['studio_operations.queue', 'Work queue'], ['studio_operations.queue_desc', 'Find, inspect and complete tasks by due date and status.']],
    tree: [['studio_editor.components.tree.label', 'Tree'], ['studio_editor.components.tree.description', 'Items in folders that open and close.']],
    wizard: [['studio_editor.components.wizard.label', 'Wizard'], ['studio_editor.components.wizard.description', 'A form split into steps, one at a time.']],
};

/** The English default of a key, for a caller outside the translation context (a pure helper's default). */
const ENGLISH: TranslateFn = (_key, fallback) => (typeof fallback === 'string' ? fallback : '');

/**
 * The type's name: "Button" / "Knop". Unknown types keep the catalog's label, else their id.
 * Without a translator (a pure helper called outside a component) it is the English name.
 */
export function componentTypeLabel(type: string | null | undefined, t: TranslateFn | null = null): string {
    const tr = t ?? ENGLISH;
    const text = type ? TYPES[type] : undefined;
    if (text) return tr(text[0][0], text[0][1]);
    return getComponentEntry(type)?.label || type || tr('studio_apps_insp.node.component', 'Component');
}

/** One plain sentence about what the type is for, or null when there is none. */
export function componentTypeDescription(type: string | null | undefined, t: TranslateFn): string | null {
    const text = type ? TYPES[type] : undefined;
    return text ? t(text[1][0], text[1][1]) : null;
}

/** The English labels, by type (componentTypeText.test.ts compares them with the catalog). */
export const COMPONENT_TYPE_ENGLISH: Record<string, string> = Object.fromEntries(Object.entries(TYPES).map(([type, [[, label]]]) => [type, label]));
