// @typecheck strict
'use strict';
/**
 * The text of the files a compaction folds away, carried into its summary block (core/llm/compaction.js).
 */

// Per-file cap when carrying extracted text forward into the summary block.
// Sized to fit a typical script/spreadsheet without truncation (was 8k, which
// chopped the middle out of most uploads and broke BFSF-162). Anything larger
// still gets head-truncated with a marker pointing at the RustFS storage key.
const SUMMARY_FILE_TEXT_MAX_CHARS = 40_000;

/**
 * The extracted text of each hoisted file as a text block of the summary, cut at SUMMARY_FILE_TEXT_MAX_CHARS with a
 * note that the full text is available on demand. A file without text gives no block.
 * @param {Array<{ extractedText?: unknown, storageKey?: string, name?: string }>} attachments
 * @param {boolean} onDemand files are read on demand (read_file): no file text in the summary
 * @returns {Array<{ type: 'text', text: string }>}
 */
function summaryFileBlocks(attachments, onDemand) {
    /** @type {Array<{ type: 'text', text: string }>} */
    const blocks = [];
    if (onDemand) return blocks;
    for (const att of attachments) {
        const raw = typeof att.extractedText === 'string' ? att.extractedText : '';
        if (!raw) continue;
        if (raw.length <= SUMMARY_FILE_TEXT_MAX_CHARS) { blocks.push({ type: 'text', text: raw }); continue; }
        const head = raw.slice(0, SUMMARY_FILE_TEXT_MAX_CHARS - 200);
        const ref = att.storageKey ? ` storageKey=${att.storageKey}` : '';
        blocks.push({ type: 'text', text: `${head}\n\n[…${att.name || 'file'} truncated for summary; full text available on demand${ref}]` });
    }
    return blocks;
}

module.exports = { summaryFileBlocks, SUMMARY_FILE_TEXT_MAX_CHARS };
