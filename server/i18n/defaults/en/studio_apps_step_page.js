// @typecheck strict
// App Studio action editor, paged reads and file submissions.
module.exports = {
    "studio_apps_step_page.blurb": "Read up to 200 records at a time and continue from the last record.",
    "studio_apps_step_page.columns": "Columns to read",
    "studio_apps_step_page.cursor": "Continue from",
    "studio_apps_step_page.cursor_hint": "Leave empty for the first page. For the next page, use the previous nextCursor.",
    "studio_apps_step_page.group_rows": "Save groups of rows together",
    "studio_apps_step_page.group_rows_hint": "Set a submission reference. Add one or two loops of 1–200 rows with one write per row, then a final record to save.",
    "studio_apps_step_page.label": "Read a page of records",
    "studio_apps_step_page.limit": "Rows per page (1–200)",
    "studio_apps_step_page.prepare_files": "Prepare files before saving",
    "studio_apps_step_page.prepare_files_hint": "Set a submission reference. Generate up to two files first, then save them in file fields on the records.",
    "studio_apps_step_page.read_access": "Each page includes only the rows and columns the current user can access.",
    "studio_apps_step_page.result": "Process the records, then check hasMore before requesting the next page.",
    "studio_apps_step_page.source": "Choose an app table and any filters. Records are ordered by ID.",
    "studio_apps_step_page.write_access": "The server checks the current user’s access before saving the records.",
};
