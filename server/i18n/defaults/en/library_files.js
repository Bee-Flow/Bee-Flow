// @typecheck strict
// English GUI defaults — namespace "library_files": every key whose part before the first "." is "library_files".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
// The sentences a member may see when the server refuses something about a file in Documents, by the error code the
// routes answer with (routes/studioDocuments/libraryFiles.mts, stores/document/libraryFiles.mts).
module.exports = {
    "library_files.errors.file_type_unsupported": "Documents keeps Word, Excel, PowerPoint and PDF files and pictures.",
    "library_files.errors.file_macro_unsupported": "Files with macros (.docm, .xlsm, .pptm) cannot be added to Documents.",
    "library_files.errors.file_too_large": "This file is larger than Documents keeps.",
    "library_files.errors.file_empty": "This file is empty.",
    "library_files.errors.file_unsafe": "This file did not pass the virus check.",
    "library_files.errors.file_limit_reached": "You have reached the number of files Documents keeps for one person.",
    "library_files.errors.file_archived": "This file is archived. Bring it back from the archive first.",
    "library_files.errors.file_fixed": "A file in Documents changes through its versions; only its name can be changed.",
    "library_files.errors.file_read_only": "You can read this file, but not change it.",
    "library_files.errors.too_many_versions": "This file already has the most versions that are kept for one file.",
    "library_files.errors.file_not_found": "This file could not be found.",
    "library_files.errors.file_sealed": "This file cannot be opened.",
    "library_files.errors.already_in_documents": "This file is already in Documents.",
    "library_files.errors.convert_unsupported": "Only a Word or PDF file can be turned into a text.",
    "library_files.errors.file_not_for_chat": "Only Word, Excel, PowerPoint and PDF files and pictures can be opened in a chat.",
    "library_files.errors.project_role": "Only an editor of the project can add files to it.",
    "library_files.errors.conversation_not_found": "This conversation could not be found.",
    "library_files.errors.storage_unavailable": "File storage is not available right now. Try again in a minute.",
};
