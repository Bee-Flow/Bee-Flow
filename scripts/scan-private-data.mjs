#!/usr/bin/env node
/**
 * Check staged changes or outgoing Git commits for private data and accidental attachments.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasPrivateTerm, lineFindings, pathRules, readTerms } from './lib/private-data-patterns.mjs';

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIFF = ['--patch-with-raw', '-z', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv',
    '--diff-filter=AMT', '--ignore-submodules=none', '--unified=0', '--output-indicator-new=+',
    '--output-indicator-old=-', '--output-indicator-context= '];

class ScanError extends Error {}

function git(args) {
    try {
        return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024 });
    } catch {
        throw new ScanError('Git could not read the selected changes. Fetch missing revisions and check this checkout.');
    }
}

function commitOf(ref) {
    return git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
}

function textLines(text) {
    return text.split('\n').map((value, i) => ({ line: i + 1, value }));
}

function addedLines(patch) {
    const added = [];
    let line = 0;
    for (const value of patch.split('\n')) {
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(value);
        if (hunk) { line = Number(hunk[1]); continue; }
        if (!line || (value[0] !== '+' && value[0] !== ' ')) continue;
        if (value[0] === '+') added.push({ line, value: value.slice(1) });
        line++;
    }
    return added;
}

/** Git emits NUL-separated paths before the patch. Match by order, including quoted paths. */
function diffFindings(diff, terms) {
    if (!diff) return [];
    const separator = diff.indexOf('\0\0');
    if (separator < 0) throw new ScanError('Unexpected Git diff format.');
    const raw = diff.slice(0, separator).split('\0');
    const patches = diff.slice(separator + 2).split(/(?:^|\n)diff --git /).slice(1);
    if (raw.length !== patches.length * 2) throw new ScanError('Git diff paths and patches did not match.');
    return patches.flatMap((patch, i) => {
        const file = raw[i * 2 + 1];
        const pathHits = pathRules(file, terms).map(rule => ({ rule, line: 0 }));
        return [...pathHits, ...lineFindings(file, addedLines(patch), terms)]
            .map(finding => ({ ...finding, file, fileNumber: i + 1 }));
    });
}

const identity = ({ file, rule, line }) => JSON.stringify([file, rule, line]);

function commitFindings(commit, parents, terms) {
    const first = parents[0]
        ? diffFindings(git(['diff', ...DIFF, parents[0], commit, '--']), terms)
        : diffFindings(git(['diff-tree', '--root', '-r', '--no-commit-id', ...DIFF, commit, '--']), terms);
    // Merge resolutions are new where the same line was absent from every parent.
    // This also avoids treating a routine main merge as a reintroduction of old data.
    const otherParents = first.length ? parents.slice(1).map(parent =>
        new Set(diffFindings(git(['diff', ...DIFF, parent, commit, '--']), terms).map(identity))) : [];
    const findings = first.filter(finding => otherParents.every(hits => hits.has(identity(finding))));
    const message = git(['show', '-s', '--format=%B', commit, '--']);
    findings.push(...lineFindings('commit message', textLines(message), terms, true));
    return findings.map(finding => ({ ...finding, commit }));
}

function historyFindings(tips, excluded, terms) {
    if (!tips.length) return [];
    const list = git(['rev-list', '--parents', '--reverse', ...new Set(tips), '--not', ...new Set(excluded), '--']).trim();
    return list ? list.split('\n').flatMap(row => {
        const [commit, ...parents] = row.split(' ');
        return commitFindings(commit, parents, terms);
    }) : [];
}

function rangeFindings(range, terms) {
    const refs = range?.split('..');
    if (refs?.length !== 2 || !refs.every(ref => ref && !ref.startsWith('-'))) {
        throw new ScanError('Private data scan expects --range <base>..<head>.');
    }
    const [base, head] = refs.map(commitOf);
    return historyFindings([head], [base], terms);
}

function pushFindings(remote, terms) {
    const pushed = readFileSync(0, 'utf8').trim();
    if (!pushed) return [];
    const oldTips = [];
    const tips = [];
    for (const entry of pushed.split('\n')) {
        const [, local, , previous, extra] = entry.split(' ');
        if (extra || !OBJECT_ID.test(local) || !OBJECT_ID.test(previous)) throw new ScanError('Invalid pre-push input.');
        if (/^0+$/.test(local)) continue; // deleting a ref sends no content
        tips.push(commitOf(local));
        if (!/^0+$/.test(previous)) oldTips.push(commitOf(previous));
    }
    if (!tips.length) return [];
    const knownRemote = git(['for-each-ref', '--format=%(objectname)', `refs/remotes/${remote}/`]).trim();
    if (knownRemote) oldTips.push(...knownRemote.split('\n'));
    return historyFindings(tips, oldTips, terms);
}

function pullRequestFindings(file, terms) {
    const { pull_request: pullRequest } = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof pullRequest?.title !== 'string' || (pullRequest.body !== null && typeof pullRequest.body !== 'string')) {
        throw new ScanError('GitHub event file does not contain pull request text.');
    }
    return lineFindings('draft text', textLines(`${pullRequest.title}\n${pullRequest.body ?? ''}`), terms, true);
}

/** @param {string[]} args */
function scan(args, terms) {
    const [mode = '--staged', arg] = args;
    if (mode === '--staged' && arg === undefined) return diffFindings(git(['diff', '--cached', ...DIFF, '--']), terms);
    if (mode === '--range') return rangeFindings(arg, terms);
    if (mode === '--push' && arg && !arg.startsWith('-')) return pushFindings(arg, terms);
    if (mode === '--stdin' && arg === undefined) return lineFindings('draft text', textLines(readFileSync(0, 'utf8')), terms, true);
    if (mode === '--pull-request' && arg) return pullRequestFindings(arg, terms);
    throw new ScanError('Usage: node scripts/scan-private-data.mjs [--staged | --range <base>..<head> | --stdin]');
}

function location(finding, terms) {
    if (!finding.file) return finding.commit ? 'commit message' : 'draft text';
    const redact = process.env.GITHUB_ACTIONS === 'true' || hasPrivateTerm(finding.file, terms);
    return redact ? `file ${finding.fileNumber}` : JSON.stringify(finding.file);
}

function report(findings, terms) {
    const groups = new Map();
    for (const finding of findings) {
        const key = JSON.stringify([finding.commit, finding.file, finding.rule]);
        const group = groups.get(key);
        if (group) group.count++;
        else groups.set(key, { finding, count: 1 });
    }
    for (const { finding, count } of groups.values()) {
        const revision = finding.commit ? `commit ${finding.commit.slice(0, 12)} ` : '';
        const line = finding.line ? `:${finding.line}` : '';
        const more = count > 1 ? ` (${count} matches in this file or message)` : '';
        console.error(`${revision}${location(finding, terms)}${line} [${finding.rule}]${more}`);
    }
}

try {
    const commonDir = git(['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
    const terms = readTerms(join(commonDir, 'info', 'private-data-terms'));
    const findings = scan(process.argv.slice(2), terms);
    if (findings.length) {
        report(findings, terms);
        console.error('Potential private data found. Replace real values with synthetic examples or keep the source outside Git.');
        if (process.env.GITHUB_ACTIONS === 'true') console.error('Run this scan locally to see filenames.');
        process.exitCode = 1;
    } else {
        console.log('Private data scan passed.');
    }
} catch (error) {
    console.error(error instanceof ScanError ? error.message : 'Private data scan could not finish. Check Git and the local private-data-terms file.');
    process.exitCode = 2;
}
