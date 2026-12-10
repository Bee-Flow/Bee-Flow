import { readFileSync } from 'node:fs';

const PRIVATE_ATTACHMENT = /\.(?:docx?|docm|xlsx?|xlsm|pptx?|pptm|pdf|eml|msg|mbox|pst|har|vtt|srt|zip)$/i;
const SAMPLE_PATH = /(?:^|\/)(?:__tests__|fixtures?|mocks?|samples?|examples?|testutils|eval|demo|reports|research_notes)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\.(?:csv|tsv|jsonl)$/i;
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
    if (PRIVATE_ATTACHMENT.test(file)) rules.push('private-attachment-format');
    return rules;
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
    const scanEmail = message || SAMPLE_PATH.test(file);
    const scanTranscript = message || /\.(?:txt|md|mdx)$/i.test(file);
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
