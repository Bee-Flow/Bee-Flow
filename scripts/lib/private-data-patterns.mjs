import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

const PRIVATE_ATTACHMENTS = new Set([
    '.doc', '.docx', '.docm', '.xls', '.xlsx', '.xlsm', '.ppt', '.pptx', '.pptm',
    '.pdf', '.eml', '.msg', '.mbox', '.pst', '.har', '.vtt', '.srt', '.zip',
]);
const SAMPLE_DIRECTORIES = new Set([
    '__tests__', 'fixture', 'fixtures', 'mock', 'mocks', 'sample', 'samples', 'example',
    'examples', 'testutils', 'eval', 'demo', 'reports', 'research_notes',
]);
const SAMPLE_EXTENSIONS = new Set(['.csv', '.tsv', '.jsonl']);
const TRANSCRIPT_EXTENSIONS = new Set(['.txt', '.md', '.mdx']);
const TEST_EXTENSIONS = new Set(
    ['', 'c', 'm'].flatMap(prefix => ['js', 'jsx', 'ts', 'tsx'].map(ext => `.${prefix}${ext}`)),
);
const MAILBOX = /[a-z0-9][a-z0-9.!#$%&'*+/=?^_`{|}~-]*@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;
const EXAMPLE_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|example|invalid|test|localhost)$/i;
const URL_AUTHORITY_PREFIX = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>/@]*$/i;
const GIT_IDENTITY_TRAILER = /^(?:Co-authored-by|Signed-off-by): [^<>]+ <[^<>]+>$/i;
const ATTRIBUTED_TURN = /^\s*\[([^\]\r\n]{1,100})\]\s+(?:\d{1,2}:)?\d{2}:\d{2}\s*[-–]\s*(?:\d{1,2}:)?\d{2}:\d{2}:\s*\S/;
const SYNTHETIC_SPEAKER = /^(?:speaker|spreker)\s+\d+$/i;

/** Match a private term across case, accents, punctuation and separators. */
function fold(value) {
    return value.normalize('NFKD').toLowerCase().replace(/\p{M}|[^\p{L}\p{N}]+/gu, '');
}

export function readTerms(file) {
    let source;
    try { source = readFileSync(file, 'utf8'); }
    catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return [];
    }
    const terms = source.split(/\r?\n/).map(line => line.trim())
        .filter(line => line && !line.startsWith('#')).map(fold);
    if (terms.some(term => term.length < 4)) throw new Error('Private terms need at least four letters or digits.');
    return [...new Set(terms)];
}

export function hasPrivateTerm(value, terms) {
    if (!terms.length) return false;
    const normalized = fold(value);
    return terms.some(term => normalized.includes(term));
}

export function pathRules(file, terms) {
    const rules = [];
    if (hasPrivateTerm(file, terms)) rules.push('private-term-in-filename');
    const name = file.toLowerCase().split('/').at(-1);
    if (PRIVATE_ATTACHMENTS.has(name) || PRIVATE_ATTACHMENTS.has(extname(name))) rules.push('private-attachment-format');
    return rules;
}

function isSamplePath(file, extension) {
    if (SAMPLE_EXTENSIONS.has(extension) || file.split('/').slice(0, -1).some(part => SAMPLE_DIRECTORIES.has(part))) return true;
    if (!TEST_EXTENSIONS.has(extension)) return false;
    const stem = file.slice(0, -extension.length);
    return stem.endsWith('.test') || stem.endsWith('.spec');
}

function containsNonExampleEmail(value) {
    for (const match of value.matchAll(MAILBOX)) {
        if (EXAMPLE_DOMAIN.test(match[1])) continue;
        if (!URL_AUTHORITY_PREFIX.test(value.slice(0, match.index))) return true;
    }
    return false;
}

/** Decide from added lines, so old examples can be removed without reporting their values. */
export function lineFindings(file, lines, terms, message = false) {
    const findings = [];
    const path = file.toLowerCase();
    const name = path.split('/').at(-1);
    const extension = extname(name) || name;
    const scanEmail = message || isSamplePath(path, extension);
    const scanTranscript = message || TRANSCRIPT_EXTENSIONS.has(extension);
    const turns = [];
    for (const { line, value } of lines) {
        if (hasPrivateTerm(value, terms)) findings.push({ rule: 'private-term', line });
        const identity = file === 'commit message' && GIT_IDENTITY_TRAILER.test(value);
        if (scanEmail && !identity && containsNonExampleEmail(value)) {
            findings.push({ rule: 'non-example-email', line });
        }
        const speaker = scanTranscript && ATTRIBUTED_TURN.exec(value)?.[1];
        if (speaker && !SYNTHETIC_SPEAKER.test(speaker.trim())) turns.push(line);
    }
    if (turns.length >= 2) findings.push({ rule: 'attributed-transcript', line: turns[0] });
    return findings;
}
