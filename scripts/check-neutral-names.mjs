#!/usr/bin/env node
/**
 * Neutral names: App Studio's data, code, report and test features never name or imitate another vendor's product.
 *
 * The repository is public and provider-neutral. An identifier, file name, comment, test, screen text, AI prompt,
 * tool description or document in the covered places may not name a comparable product or borrow its function
 * names. The forbidden terms are stored only as SHA-256 hashes of their lower-case spelling, so neither this script
 * nor its test contains them. A one-letter product name cannot be linted and is not in the list.
 *
 * How a line is read: it is split into tokens on every non-alphanumeric character (`_`, `-`, `.`, spaces, ...), on
 * case changes (camelCase, PascalCase) and between letters and digits. Each run of one, two or three adjacent tokens
 * is joined, lower-cased and hashed, so a two- or three-word name is caught in any spelling (spaced, camelCase,
 * snake_case, kebab-case, glued together). Function names are matched only as a whole upper-case word (letters and
 * digits between non-word characters), so the ordinary English verb in lower case is not hit.
 *
 * What is checked:
 *   - every text file, and its path, under COVERED_DIRS (a directory that does not exist yet is skipped) and the
 *     COVERED_FILES (i18n namespaces and prompt topics of those features); a new feature directory is one more
 *     entry in COVERED_DIRS;
 *   - every text file under docs/ (not node_modules or build output);
 *   - in the existing registry files (REGISTRY), only the lines added since the base: the merge base of HEAD with
 *     `--base <rev>` or else origin/main, compared with the working tree, plus untracked registry files. Without a
 *     base (a shallow clone) that part is skipped with a note; CI runs it with `--base`.
 *
 * Usage:
 *   node scripts/check-neutral-names.mjs                 tree check, plus the registry lines added since origin/main
 *   node scripts/check-neutral-names.mjs --base <rev>    the same against <rev>
 * Exit 1 lists file:line for every hit, 0 when clean, 2 on a usage error.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './entry-point.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Directories that belong wholly to the new App Studio features. Missing ones are skipped. */
export const COVERED_DIRS = [
    'server/appStudio/code',
    'server/appStudio/warehouse',
    'server/appStudio/goLive',
    'server/appStudio/appTests',
    'server/appStudio/testWorld',
    'server/core/dataEngine/measures',
    'server/core/dataEngine/recipeSteps',
    'server/shared/appCode',
    'server/stores/studioAppCode',
    'agent-hub/src/appCode',
    'agent-hub/src/components/admin/Studio/AppStudio/warehouse',
    'agent-hub/src/components/admin/Studio/AppStudio/measures',
    'agent-hub/src/components/admin/Studio/AppStudio/tests',
    'agent-hub/src/components/admin/Studio/AppStudio/runtime/code',
    'agent-hub/src/components/admin/Studio/AppStudio/runtime/probe',
    'docs',
];

const NAMESPACES = ['studio_code', 'studio_warehouse', 'studio_query', 'studio_measures', 'studio_reports', 'studio_tests'];
const PROMPT_TOPICS = ['code', 'warehouse', 'measures', 'testing'];

/** Single files of those features: their i18n namespaces (English and Dutch) and their AI prompt topics. */
export const COVERED_FILES = [
    ...NAMESPACES.flatMap((ns) => [`server/i18n/defaults/en/${ns}.js`, `server/i18n/defaults/nl/${ns}.json`]),
    ...PROMPT_TOPICS.map((topic) => `server/appStudio/builderPrompt/${topic}Topic.mts`),
];

/** Existing registry files, shared with older features: only their added lines are checked. */
export const REGISTRY = [
    /(^|\/)vocabularySince\.js$/,
    /(^|\/)componentSpecs\//,
    /(^|\/)stepMeta\.js$/,
    /(^|\/)triggers\/triggerKinds\.mts$/,
    /(^|\/)definitionKeys\//,
    /(^|\/)builderTools\/tools\//,
];

const SKIP_DIRS = new Set(['node_modules', 'build', 'dist', 'coverage', '.docusaurus', '.cache']);
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|xlsx|docx|pptx|wasm)$/i;

/** SHA-256 of product names, lower case, words glued together. */
const NAME_HASHES = new Set([
    '2e2c6b2f5ad98d7d8d22baaf3b6df79298ed3b72db169ff3865400ecdae91972',
    '272ff7a16f20416837ef07c88dcb82c8c5041f55998507ccfd558c8e00795fcb',
    'a7ac2ba67b031a5839d47c23e0a3e344777019d854a4ebf6ea91c6f42e91f199',
    '29320e5c6f5022a453f935f588d1c85ff5dd949bd9758d361143300ad31a3b0a',
    'b8ca952144f27e337e7a106a8c6f029f6d7450a99b40bf805a736b12da80c60e',
    '4b79be6a5c777ed09b7b10b6601f002f10149444bd37b98b6f3706e0018767d7',
    '5f0974ee455c4cd57c58dfb04f3d070b1f365d0ed4401dbf28089b308b019a67',
    'c6b875c3bd6d48b9a7eecc6340e6fc20ba025d5917eeefa44dc4622670b47df0',
    '6dba3a13c651aef3cdee48f58c9d8cd774d585a01c31620cc6169317faf6804f',
    'beb6094f9525a08193891edccb44234473d25a91b57326b84e11ee1b5bfb75b0',
    'd133efd9800e396abbeb9de0cc7a6f873d58159121a0fc587f8a2ec1208ad50a',
    '7930172fa3e0d4a2f46670c653a38b4f24c77fae5d9d7097c09673dd2475f535',
    'de46c90600c90e19042decf2cedf8dbb05ee7f2d5a867d6fa670f84c54d6114c',
    'e53f328e95a24fd44c9df766abb3f8c076aa3dae790f5fdd6d859f295837b24d',
    '1a5ebadf239c1e5e7a7a38aaf662bb8cd157e6af7ebc3977c9b335903976b4ca',
]);

/** SHA-256 of product function names, lower case; matched only where the source writes them in upper case. */
const FUNCTION_HASHES = new Set([
    'edca249d8d1f9a5b7d1a0f3ef54e3969bf3acb65499aaea1316cc43a98315502',
    'ab4f669912e4861c2dea0a7794069aa1d73fb07c2ccb2c3fc9653754b71f20c4',
    '346fa3af072edc89874f410e84310b15c45e291f348e2f189be763d7f4b913ac',
    '341a9b402b8b1e8e8fe9618bb5cdfb8ed8124ac7144d7fa5b4c5d2f62d891cd8',
    '34f4cabdefbf97704930110487eadf87676c91a71f8ea8c169e1928f039ad2d4',
    '186930b06971103cbbbe75424d71dce29ba7b237d4a80cb19b770e6ca5153ab5',
    '3076bfbbea0add340d3d7718c98621909f493b26eb8c234b40902b7ee42438bf',
    '98bbbfb591fcce33ee1282175bf675aa2423e7eb1b2a1250618d1bb80d2578ba',
    'f7befd74d5b47cb805c95097905921275d29a8ec4c36a740de491a023c4ab735',
    '9967730c7e31ee22afa7e3bec5cdaa7598c4b80e64a6f14e0d6b9d194b854bd7',
    '77a6d7d9b48d2181d429a2b8209a9bdf2c964abeaa23983bb0a0cd2b366d0298',
    'e57f03323cd698650b90f39dd6e6d83d20fe8cf98c4fe6feec43cb07a093a11b',
    'f26c908b0919491f205fc9f14d3fdbd3849b697cbbd0e751daa645b72a31e146',
    '1e6ef46fe23ea5494071b8ebde138020de589eeedd599201886d6cffa7287195',
    '13d75565cb78218c8c6fd090ebe8fd2bde5d37beb1493f4f09365955586232c5',
    'd23c106a701b1f6e2eeb81c6a691a432083e8df37c57599e275fe4c6ec00aae2',
    '00f51d30aea2a10e0a5ee0fc2fe2cebe02d25be3f9f51e0e4cd7850d5c364007',
    '4b957b533b406750934e638f9606a6d968c2fbd0b83f8e73c6d38d45b2533374',
    '34c09b612446cdd2a34c27c06a0b47da943fef8084772a8124b50f1b563d79bb',
    '39f19633974cc157912a863bb007336b71fabd83ea35eee88696a55e94257933',
    '2082a82d61b3d4d41bb1a4a7cb74b82be5c0dbfc572729694f1f9e756e55e17a',
    '9bd0569f27e4738b6c9806b6348d2fc8e0eb1f93fa688f0f1eb9e8d53765f790',
    '74a35789c3abd7c90f7b0bd9ae34474966605c5cb936ad840e7154eb8077432a',
    'b17d7b1e55b01f8a2ffd8a4ec0781b609a98bcf062dc160bf97526f2deb286a8',
    'a625947692be8a98f989eac2fd58272b1427cf004492c35259ff3b903beaeb1e',
    '27bf451e14721a2ee6cf9c5e1ad1b34a8a1f113a0bba3f0321d08074d65c5d10',
    '0c1b3a3342d290d3a881771bf1dea14af84f3f32a56f956d3ea94020dde362fb',
    '77cc0e117e4e2e5e82b808d58fa487f0c067153b057f086f8f64e7a8ebdf173b',
    'fabab5076e6e7eadf587c1ccf75cdf75a28df2ad9941d077585beace7f821fa6',
    '91e0761d2f47ae757bd92a853d390d0b58adff6d18b4d98a89dd66e9fcc6f7de',
    '23c3c5f374f6844061b211ec765fba786ba10679dd8c337dc1970b5d716f5382',
    '842f6034a165fed6ac1de1f1c96e137297ca6deb756bb899cd982de9a6e8a361',
    'c83296c2c3baac1e78bcd6c88887f8dc057b3769e9e5e9286da2de6e6360969b',
    'b7ce33b496901deac057c7a326684585525f1c1a409660464541c332ffc553a3',
]);

const MAX_WORDS = 3;

const memo = new Map();
/** Hash with a cache: the same words recur on most lines. */
function sha256(text) {
    let hex = memo.get(text);
    if (hex === undefined) {
        hex = createHash('sha256').update(text).digest('hex');
        memo.set(text, hex);
    }
    return hex;
}

/** The tokens of a line: split on non-alphanumerics, case changes and letter/digit boundaries. */
export function tokens(line) {
    return line
        .split(/[^A-Za-z0-9]+/)
        .flatMap((chunk) => chunk.split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])/))
        .filter(Boolean);
}

/**
 * The forbidden terms in one line, as the text that matched.
 * @param {string} line
 * @returns {string[]}
 */
export function lineHits(line) {
    const hits = [];
    const words = tokens(line);
    for (let i = 0; i < words.length; i++) {
        for (let n = 1; n <= MAX_WORDS && i + n <= words.length; n++) {
            const run = words.slice(i, i + n);
            if (NAME_HASHES.has(sha256(run.join('').toLowerCase()))) hits.push(run.join(' '));
        }
    }
    for (const match of line.matchAll(/(?<![A-Za-z0-9_])[A-Z][A-Z0-9]*(?![A-Za-z0-9_])/g)) {
        if (FUNCTION_HASHES.has(sha256(match[0].toLowerCase()))) hits.push(match[0]);
    }
    return hits;
}

/**
 * Hits in a text; `only` limits them to these 1-based line numbers.
 * @param {string} text
 * @param {Set<number>} [only]
 * @returns {{ line: number, hits: string[] }[]}
 */
export function textHits(text, only) {
    const out = [];
    text.split('\n').forEach((value, i) => {
        if (only && !only.has(i + 1)) return;
        const hits = lineHits(value);
        if (hits.length) out.push({ line: i + 1, hits });
    });
    return out;
}

function readText(file) {
    if (BINARY.test(file)) return null;
    const buf = fs.readFileSync(file);
    return buf.includes(0) ? null : buf.toString('utf8');
}

function walk(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

/** Findings for the covered directories and files under `root`, paths included. */
export function treeFindings(root) {
    const files = [];
    for (const dir of COVERED_DIRS) {
        const abs = path.join(root, dir);
        if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs, files);
    }
    for (const file of COVERED_FILES) {
        const abs = path.join(root, file);
        if (fs.existsSync(abs)) files.push(abs);
    }
    const findings = [];
    for (const abs of files) {
        const rel = path.relative(root, abs).split(path.sep).join('/');
        const pathHits = lineHits(rel);
        if (pathHits.length) findings.push({ file: rel, line: 0, hits: pathHits });
        const text = readText(abs);
        if (text !== null) for (const hit of textHits(text)) findings.push({ file: rel, ...hit });
    }
    return findings;
}

function git(cwd, args) {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
    return r.status === 0 ? r.stdout : null;
}

/** The commit to compare against: the merge base with `base` (or origin/main), or `base` itself; null when none. */
export function resolveBase(cwd, base) {
    const ref = base ?? 'origin/main';
    if (git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) === null) return null;
    return git(cwd, ['merge-base', 'HEAD', ref])?.trim() || (base ?? null);
}

/** Added line numbers per file in a `git diff --unified=0` patch. */
export function addedLines(patch) {
    const files = new Map();
    let current = null;
    for (const value of patch.split('\n')) {
        if (value.startsWith('+++ ')) {
            current = value === '+++ /dev/null' ? null : value.slice(6);
            if (current && !files.has(current)) files.set(current, new Set());
            continue;
        }
        const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(value);
        if (hunk && current) {
            const start = Number(hunk[1]);
            const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
            for (let n = start; n < start + count; n++) files.get(current).add(n);
        }
    }
    return files;
}

const isRegistry = (file) => !file.includes('node_modules/') && REGISTRY.some((re) => re.test(file));

/** Findings on the registry lines added since `base` (working tree included) and in untracked registry files. */
export function registryFindings(root, base) {
    const patch = git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', '--diff-filter=AM', base, '--']);
    if (patch === null) throw new Error(`git diff against ${base} failed`);
    const findings = [];
    for (const [file, lines] of addedLines(patch)) {
        if (!isRegistry(file) || !fs.existsSync(path.join(root, file))) continue;
        const text = readText(path.join(root, file));
        if (text !== null) for (const hit of textHits(text, lines)) findings.push({ file, ...hit });
    }
    const untracked = (git(root, ['ls-files', '--others', '--exclude-standard']) ?? '').split('\n').filter(Boolean);
    for (const file of untracked.filter(isRegistry)) {
        const pathHits = lineHits(file);
        if (pathHits.length) findings.push({ file, line: 0, hits: pathHits });
        const text = readText(path.join(root, file));
        if (text !== null) for (const hit of textHits(text)) findings.push({ file, ...hit });
    }
    return findings;
}

export function main(argv = process.argv.slice(2), root = ROOT, log = console) {
    const i = argv.indexOf('--base');
    if (i !== -1 && (!argv[i + 1] || argv[i + 1].startsWith('-'))) {
        log.error('check-neutral-names: --base needs a revision');
        return 2;
    }
    const unknown = argv.filter((_, j) => i === -1 || (j !== i && j !== i + 1));
    if (unknown.length) {
        log.error(`check-neutral-names: unknown argument ${unknown[0]}`);
        return 2;
    }
    const findings = treeFindings(root);
    const base = resolveBase(root, i === -1 ? undefined : argv[i + 1]);
    if (base) findings.push(...registryFindings(root, base));
    else log.log('neutral-names: no base commit (origin/main not found); the added registry lines are not checked here, CI checks them with --base');
    for (const f of findings) {
        const where = f.line ? `${f.file}:${f.line}` : `${f.file} (file name)`;
        log.error(`neutral-names: ${where}: names another vendor's product or function (${f.hits.join(', ')}); use a neutral word`);
    }
    if (!findings.length) log.log('neutral-names: ✅ no product names of other vendors in the covered places');
    return findings.length ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) process.exit(main());
