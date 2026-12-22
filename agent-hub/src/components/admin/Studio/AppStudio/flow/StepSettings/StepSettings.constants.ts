/**
 * Fields whose editor is the canvas itself — a container's CHILD steps. The
 * canvas draws those branches, and a second editor for them in a side panel
 * would be a disagreeing way to say the same thing.
 *
 * `switchCases` used to be in here too, which meant a switch's cases had no
 * editor at all: the canvas can draw a branch but has nowhere to say WHAT the
 * branch matches. So every hand-built switch had valueless cases and fell
 * through to "Otherwise". The panel now edits the case VALUES; the steps inside
 * each case stay on the canvas.
 */
export const CANVAS_TYPES = new Set(['steps']);

/**
 * Structured object types with no input here at all — the default text field
 * would render "[object Object]" and write a string back over the config.
 * Empty today: request_approval's questions and `onDecided` hook used to be
 * listed, and now have their controls under fieldTypes/ (approvalQuestions,
 * approvalOnDecided). A new structured type with no control yet goes here,
 * never into the text field.
 */
export const AI_AUTHORED_TYPES = new Set<string>();

/**
 * `<kind>.<field>` pairs the server still ACCEPTS but nothing reads. Rendering
 * an input for one is worse than rendering nothing: the builder fills it in,
 * the app ignores it, and there is no feedback anywhere. `refresh.actionId` is
 * the v2.0 field the runtime has always ignored (it reloads everything, or the
 * table/dataset named beside it). The language of a calculation is edited next to its source.
 */
export const IGNORED_FIELDS = new Set(['refresh.actionId', 'code.language']);

/**
 * Field names the product says differently than the schema does. `humanize`
 * gets the rest right; these are the ones where the wire name is not the word
 * the builder knows the thing by.
 */
export const FIELD_LABELS: Record<string, string[]> = {
    groupRows: ['studio_apps_step_page.group_rows', 'Save groups of rows together'],
    prepareFiles: ['studio_apps_step_page.prepare_files', 'Prepare files before saving'],
    automationId: ['studio_apps_edit.step_settings.field_automation', 'Automation'],
    modalId: ['studio_apps_edit.step_settings.field_dialog', 'Dialog'],
    connectorId: ['studio_apps_edit.step_settings.field_connection', 'Connection'],
    datasetId: ['studio_apps_edit.step_settings.field_saved_view', 'Saved view'],
    fileName: ['studio_apps_edit.step_settings.field_file_name', 'File name'],
    attachToRecordId: ['studio_apps_edit.step_settings.field_attach_record', 'Attach to record'],
    attachToFieldKey: ['studio_apps_edit.step_settings.field_attach_column', 'Attach to file column'],
    threadKey: ['studio_apps_edit.step_settings.field_conversation', 'Conversation'],
    poPattern: ['studio_apps_edit.step_settings.field_po_pattern', 'Purchase-order filename pattern'],
    documentMode: ['studio_apps_edit.step_settings.field_document_mode', 'Read documents as'],
    messageRecordId: ['studio_apps_step_fields.message_id.label', 'Incoming message'],
    messageOnly: ['studio_apps_step_fields.message_only.label', 'Preview mail only'],
    sourceReport: ['studio_apps_step_fields.source_report.label', 'Report source coverage'],
    sourceBatches: ['studio_apps_step_fields.source_batches.label', 'Plan batches'],
    pdfPageSize: ['studio_apps_step_fields.pdf_page_size.label', 'PDF pages per batch'],
    pdfRange: ['studio_apps_step_fields.pdf_range.label', 'PDF page range'],
    photoDetails: ['studio_apps_step_fields.photo_details.label', 'Include photo close-ups'],
    retry: ['studio_apps_edit.step_settings.field_retry', 'If it fails, try again'],
    onError: ['studio_apps_edit.step_settings.field_on_error', 'If it still fails'],
    failFast: ['studio_apps_flow_parallel.settings.fail_fast', 'Stop the other branches when one fails'],
    inputs: ['studio_logic.script_inputs', 'Inputs'],
    resultVar: ['studio_logic.script_output', 'Result'],
    code: ['studio_logic.source', 'Source code'],
    expr: ['studio_logic.condition', 'Expression'],
    purpose: ['studio_logic.intent', 'Purpose'],
    timeoutMs: ['studio_apps_step_code.field.timeout_label', 'Time limit (ms)'],
    nodeId: ['studio_apps_ui_steps.fields.node', 'Component'],
    messageExpr: ['studio_apps_dynamic_text.field_message_expr', 'Message (formula)'],
    titleExpr: ['studio_apps_dynamic_text.field_title_expr', 'Title (formula)'],
    confirmLabelExpr: ['studio_apps_dynamic_text.field_confirm_label_expr', 'Confirm button (formula)'],
    cancelLabelExpr: ['studio_apps_dynamic_text.field_cancel_label_expr', 'Cancel button (formula)'],
    screenExpr: ['studio_apps_dynamic_text.field_screen_expr', 'Screen (formula)'],
    urlExpr: ['studio_apps_dynamic_text.field_url_expr', 'Address (formula)'],
    guard: ['studio_apps_server_scope.field_guard', 'Only run when (checked on the server)'],
};

export const HINTS: Record<string, string[]> = {
    groupRows: ['studio_apps_step_page.group_rows_hint', 'Set a submission reference. Add one or two loops of 1–200 rows with one write per row, then a final record to save.'],
    prepareFiles: ['studio_apps_step_page.prepare_files_hint', 'Set a submission reference. Generate up to two files first, then save them in file fields on the records.'],
    guard: ['studio_apps_server_scope.hint_guard', 'A formula the server works out before this step. When it is not true the step is skipped and the rest goes on. Leave it empty to always run the step.'],
    messageExpr: ['studio_apps_dynamic_text.hint_text_expr', 'Used instead of the text above when it gives a result.'],
    titleExpr: ['studio_apps_dynamic_text.hint_text_expr', 'Used instead of the text above when it gives a result.'],
    confirmLabelExpr: ['studio_apps_dynamic_text.hint_text_expr', 'Used instead of the text above when it gives a result.'],
    cancelLabelExpr: ['studio_apps_dynamic_text.hint_text_expr', 'Used instead of the text above when it gives a result.'],
    screenExpr: ['studio_apps_dynamic_text.hint_screen_expr', 'Gives the id of one of this app’s screens. Used instead of the screen above.'],
    urlExpr: ['studio_apps_dynamic_text.hint_url_expr', 'Opens only https addresses on the hosts listed in the app settings under “Links from formulas”.'],
    resultVar: ['studio_apps_edit.step_settings.hint_result_var', 'The variable this step’s result lands in — formulas read it as vars.<name>.'],
    itemVar: ['studio_apps_edit.step_settings.hint_item_var', 'What each row is called inside the loop.'],
    indexVar: ['studio_apps_edit.step_settings.hint_index_var', 'What the position in the list is called (0, 1, 2…).'],
    maxIterations: ['studio_apps_edit.step_settings.hint_max_iterations', 'A ceiling, so a long list cannot run away.'],
    expr: ['studio_apps_edit.step_settings.hint_expr', 'Worked out each time the step runs.'],
    tableId: ['studio_apps_edit.step_settings.hint_table_id', 'Which of this app’s tables the step works on.'],
    datasetId: ['studio_apps_edit.step_settings.hint_dataset_id', 'Reload just this saved view instead of everything.'],
    rows: ['studio_apps_edit.step_settings.hint_rows', 'The rows that become the file — usually a table, filtered to what you want exported.'],
    slides: ['studio_apps_edit.step_settings.hint_slides', 'The outline a “Write with AI” step wrote (“# ” title, “## ” per slide, “- ” bullets), or rows with a title and content column — one slide per row.'],
    houseStyle: ['studio_apps_edit.step_settings.hint_house_style', 'Your organisation’s colours, font, logo and footer. Switch off only for a deck in someone else’s branding.'],
    columns: ['studio_apps_edit.step_settings.hint_columns', 'The column layout: rows of { name, from, value, order } — bind a table so admins edit the format as data.'],
    attachToRecordId: ['studio_apps_edit.step_settings.hint_attach_record', 'The record the file hangs off. Without it, only the app owner can download the result.'],
    attachToFieldKey: ['studio_apps_edit.step_settings.hint_attach_column', 'The file column on that record — set both or neither.'],
    threadKey: ['studio_apps_edit.step_settings.hint_thread_key', 'Which conversation’s mailed attachments to file.'],
    poPattern: ['studio_apps_edit.step_settings.hint_po_pattern', 'Filenames matching this (regex) count as the purchase order.'],
    documentMode: ['studio_apps_edit.step_settings.hint_document_mode', '“Images” forces page pictures — use it for technical drawings, whose text layer alone misleads.'],
    messageRecordId: ['studio_apps_step_fields.message_id.hint', 'Select the message row in this conversation. Leave blank for all attachments in the conversation.'],
    messageOnly: ['studio_apps_step_fields.message_only.hint', 'Read new text, table rows and file names without downloading attachments. Select an incoming message first.'],
    sourceReport: ['studio_apps_step_fields.source_report.hint', 'Return the answer in value and coverage in sourceReport. Check partial before saving.'],
    sourceBatches: ['studio_apps_step_fields.source_batches.hint', 'Prepare groups of sources without calling a model.'],
    pdfPageSize: ['studio_apps_step_fields.pdf_page_size.hint', 'Plan 1 to 20 pages per group for one PDF. This retrieves a pending mailbox file.'],
    pdfRange: ['studio_apps_step_fields.pdf_range.hint', 'Use one entry from pageBatches with source coverage enabled. The model sees only the selected pages.'],
    photoDetails: ['studio_apps_step_fields.photo_details.hint', 'For small print, add four overlapping views of the first large photo. Requires a vision model and Auto or Images mode. Extra images can increase cost.'],
    promptContext: ['studio_apps_edit.step_settings.hint_prompt_context', 'Live rows added to the prompt — the purchase-order lines, the open record, the vocabulary table.'],
    // AI step answer reliability (schema v3).
    temperature: ['studio_apps_aichecks.hint_temperature', 'From 0 to 2. Lower answers vary less between runs. Leave it empty to use the model tier’s setting.'],
    repairRounds: ['studio_apps_aichecks.hint_repair_rounds', 'How often an answer that fails its checks goes back to the AI before the step fails (0 to 3, empty = 1). Each round is one more AI call.'],
    failFast: ['studio_apps_flow_parallel.settings.fail_fast_hint', 'Off: every branch runs to its end before the failure is reported. On: the other branches stop before their next step.'],
    inputs: ['studio_apps_step_code.field.inputs_hint', 'Each input is read before the code runs, with the row access of whoever runs the action, and reaches the code as inputs.<name>.'],
    timeoutMs: ['studio_apps_step_code.field.timeout_hint', 'Leave empty for the default (1 s of computing within 5 s). At most 30000.'],
};
