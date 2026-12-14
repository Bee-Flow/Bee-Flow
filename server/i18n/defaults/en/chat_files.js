// @typecheck strict
// English GUI defaults — namespace "chat_files": every key whose part before the first "." is "chat_files".
// Merged into GUI_DEFAULTS by ./index.js. The frontend copy (agent-hub/src/i18n/en-defaults.js)
// is GENERATED from these files: after an edit, run `node scripts/gen-i18n-defaults.mjs`.
module.exports = {
    "chat_files.too_large_together": "{name} doesn't fit: the files of one message can be at most {limit} MB together. Send it in a separate message.",
    "chat_files.astra_video": "Direct chat can send MP4s to OpenAI for this turn only with GPT-6.3 Astra, the global endpoint and Privacy Shield off.",
    "chat_files.cannot_read_type": "Bee can't read {name}: this type of file isn't supported. It is attached, but Bee won't see what's in it.",
    "chat_files.read": "Read",
    "chat_files.read_one_page": "Read 1 page",
    "chat_files.read_pages": "Read {pages} pages",
    "chat_files.scan": "Scan read",
    "chat_files.pictures": "Seen as pictures only",
    "chat_files.unreadable": "Couldn't be read",
    // The chat's activity row when the AI reads an earlier file again (read_file / view_image).
    "chat_files.step_read_page": "Read page {page} of {name}",
    "chat_files.step_read_pages": "Read pages {pages} of {name}",
    "chat_files.step_read": "Read {name}",
    "chat_files.step_search": "Searched {name}",
    "chat_files.step_view_image": "Looked at {name} again",
};
