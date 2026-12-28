// @typecheck strict
'use strict';

/** A workspace is a browser-local queue for one app visit. Components and action steps
 * refer to it by name. No file bytes or paths are part of the stored definition. */
const workspace = { type: 'string', maxLen: 60, default: 'files', description: 'Shared queue name for this app visit. Start with a letter and use letters, digits or underscores.' };
const processing = {
    language: { type: 'enum', values: ['eng', 'nld', 'deu', 'fra', 'nld+eng'], default: 'eng', description: 'Locally installed OCR language.' },
    scanMode: { type: 'enum', values: ['auto', 'always', 'never'], default: 'auto', description: 'Auto reads scans. Always also checks image content on text pages. Choose never to disable OCR.' },
};
const detection = {
    ...processing,
    contacts: { type: 'boolean', default: true, description: 'Suggest common contact details such as e-mail addresses, websites and phone numbers.' },
    drawingDetection: { type: 'boolean', since: 10, default: false, description: 'In review mode, suggest regions for identifying fields, title blocks, logos and barcodes from the drawing itself. Verify each page before export.' },
    hideDrawingNumbers: { type: 'boolean', since: 10, default: false, description: 'With drawing detection, also suggest general drawing numbers. Customer references remain in scope either way.' },
    terms: { type: 'binding', description: 'Literal words or phrases, as a list or separated by commas or newlines. No regular expressions.' },
    regions: { type: 'binding', description: 'A reusable list of {x,y,width,height,page?,anchor?}. Fractions of the displayed page from its top left. Omit page for all pages. An optional literal anchor must occur on the page.' },
};
const files = {
    source: { type: 'binding', description: 'Optional list of Studio file descriptors. Without a source, use this browser workspace.' },
    fileName: { type: 'binding', description: 'Suggested ZIP name. Directories and unsafe characters are removed.' },
    include: { type: 'enum', values: ['approved', 'originals'], default: 'approved', description: 'Only reviewed, approved PDF copies by default. Choose originals explicitly to package local files of any type.' },
};

/** @param {string} kind @param {Record<string, unknown>} fields @param {string} description */
function fileStep(kind, fields, description) {
    return {
        kind, since: 7, catalogFamily: 'fileSteps', side: 'client', childSlots: [], retrySafe: false, noLoop: true,
        policy: { click: 'browser', background: 'refuse', mailboxHook: 'refuse', unattended: 'refuse', mcpRun: 'skip', mcpDryRun: 'skip', public: 'browser', test: 'skip', egress: 'internal' },
        fields: {
            workspace, ...fields,
            resultVar: { type: 'string', maxLen: 60, description: 'Optional app variable for counts or a local handle. File bytes stay in the browser.' },
        },
        summary: () => kind,
        description: description + ' Runs in the browser. Use the same workspace as file_dropzone. The ui.files.<workspace> formula exposes counts and selection, never file contents.',
    };
}

/** @param {string} label @param {string} description @param {Record<string,unknown>} props @param {string[]} parts @param {string[]} [events] */
function fileComponent(label, description, props, parts, events = []) {
    return {
        since: 7, mobile: { reason: 'Local file processing needs the web app and its browser storage and rendering APIs.' },
        label, category: 'Data', description, parts: ['root', ...parts], events,
        props: { workspace, ...props }, styleKnobs: ['span', 'height', 'radius'], defaultStyle: { span: 12 },
    };
}

module.exports = { fileStep, fileComponent, processing, detection, files };
