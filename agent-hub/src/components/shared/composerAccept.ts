/**
 * What the composer's file picker offers. The list follows what the server reads
 * (core/documents/documentParser.js, chatFiles.mts): Word, Excel and PowerPoint files in every form
 * (including macro-enabled ones and templates), OpenDocument, PDF,
 * spreadsheets as text, plain text and code, and pictures.
 */
const OFFICE = [
    '.pdf', '.docx', '.docm', '.dotx', '.dotm', '.odt',
    '.xlsx', '.xlsm', '.xltx', '.xltm', '.xlsb', '.xls', '.ods',
    '.pptx', '.pptm', '.ppsx', '.potx', '.odp',
];
const TEXT = ['.csv', '.tsv', '.rtf', '.txt', '.md', '.json', '.xml', '.js', '.jsx', '.ts', '.tsx', '.py', '.html', '.css'];

export const CHAT_FILE_EXTENSIONS: readonly string[] = [...OFFICE, ...TEXT];

/** The `accept` attribute of the chat's file input. */
export const CHAT_FILE_ACCEPT = ['image/*', ...CHAT_FILE_EXTENSIONS].join(',');
