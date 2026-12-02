// @typecheck strict
'use strict';
/**
 * What an edit of an Office package may and may not have changed, asserted on the
 * bytes of the package before and after (tests of core/documents/ooxml/ and of
 * every format module on top of it).
 *
 *   assertPackageDiff(before, after, { touched, added, removed, spans, order })
 *     - the same part names, apart from the declared additions and removals;
 *     - every part not declared touched is byte-identical as stored: compression
 *       method, CRC, sizes and the compressed bytes themselves;
 *     - the parts both packages hold are in the same entry order;
 *     - every touched or added XML part is well-formed (saxes, through xmlSpans);
 *     - for a part listed in `spans` ({ part: [{ start, end }] }, offsets into the
 *       part's ORIGINAL text, as the splices of the edit used them): everything
 *       outside those spans is unchanged and in order;
 *     - unless `order` is false: no touched or added XML part has children out of
 *       schema order that the part before the edit did not have (./ooxmlOrderCheck.js).
 *   assertOutsideSpansUnchanged(original, changed, spans, label)   that last check alone
 *   packageIssues(buffer) / assertPackageConsistent(buffer, baseline?)
 *     (no issue that the baseline package did not already have) every part has a content type, every Override names a part that exists, every
 *     rels part belongs to a part that exists, and every internal relationship
 *     targets a part that exists.
 *   readZipEntries(buffer)   the entries as the central directory lists them (raw)
 *   partText(buffer, name)   the decoded text of one part
 */

const assert = require('node:assert/strict');
const zlib = require('node:zlib');

/**
 * @typedef {{ name: string, method: number, crc32: number, compressedSize: number, uncompressedSize: number,
 *   compressed: Buffer, dir: boolean }} RawEntry
 * @typedef {{ start: number, end: number }} TextSpan
 * @typedef {{ touched?: string[], added?: string[], removed?: string[], spans?: Record<string, TextSpan[]>, order?: boolean }} DeclaredChanges
 */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** @param {Buffer} buffer */
function endOfCentralDirectory(buffer) {
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xffff); i -= 1) {
        if (buffer.readUInt32LE(i) === EOCD) return i;
    }
    throw new Error('not a zip: no end-of-central-directory record');
}

/**
 * The entries in central-directory order, with their stored (compressed) bytes.
 * @param {Buffer} buffer
 * @returns {RawEntry[]}
 */
function readZipEntries(buffer) {
    const eocd = endOfCentralDirectory(buffer);
    const count = buffer.readUInt16LE(eocd + 10);
    let at = buffer.readUInt32LE(eocd + 16);
    /** @type {RawEntry[]} */
    const out = [];
    for (let k = 0; k < count; k += 1) {
        assert.equal(buffer.readUInt32LE(at), CENTRAL, 'central directory entry');
        const nameLength = buffer.readUInt16LE(at + 28);
        const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
        const local = buffer.readUInt32LE(at + 42);
        assert.equal(buffer.readUInt32LE(local), LOCAL, `local header of ${name}`);
        const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
        const compressedSize = buffer.readUInt32LE(at + 20);
        out.push({
            name,
            method: buffer.readUInt16LE(at + 10),
            crc32: buffer.readUInt32LE(at + 16),
            compressedSize,
            uncompressedSize: buffer.readUInt32LE(at + 24),
            compressed: buffer.subarray(dataStart, dataStart + compressedSize),
            dir: name.endsWith('/'),
        });
        at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    }
    return out;
}

/** @param {RawEntry} entry */
function inflate(entry) {
    if (entry.method === 0) return Buffer.from(entry.compressed);
    if (entry.method === 8) return zlib.inflateRawSync(entry.compressed);
    throw new Error(`${entry.name}: compression method ${entry.method}`);
}

/** @param {string} name */
function looksXml(name) {
    const lower = name.toLowerCase();
    return lower.endsWith('.xml') || lower.endsWith('.rels');
}

/** @param {Buffer} buffer @param {string} name */
function partText(buffer, name) {
    const { decodePart } = /** @type {typeof import('../core/documents/ooxml/xmlBytes.mts')} */ (require('../core/documents/ooxml/xmlBytes.mts'));
    const entry = readZipEntries(buffer).find((e) => e.name === name);
    assert.ok(entry, `no part ${name}`);
    return decodePart(inflate(entry), name).text;
}

/**
 * Everything outside `spans` (offsets into `original`) is in `changed`, unchanged and in order.
 * @param {string} original @param {string} changed @param {TextSpan[]} spans @param {string} [label]
 */
function assertOutsideSpansUnchanged(original, changed, spans, label = 'part') {
    const sorted = [...spans].sort((x, y) => x.start - y.start || x.end - y.end);
    /** @type {string[]} */
    const segments = [];
    let at = 0;
    for (const s of sorted) {
        assert.ok(s.start >= at, `${label}: spans overlap at ${s.start}`);
        segments.push(original.slice(at, s.start));
        at = s.end;
    }
    const head = /** @type {string} */ (segments[0] ?? original.slice(at));
    const tail = original.slice(at);
    assert.ok(changed.startsWith(head), `${label}: the text before the first span changed`);
    assert.ok(changed.endsWith(tail), `${label}: the text after the last span changed`);
    const tailStart = changed.length - tail.length;
    let pos = head.length;
    assert.ok(tailStart >= pos, `${label}: text outside the spans overlaps`);
    for (const segment of segments.slice(1)) {
        const found = changed.indexOf(segment, pos);
        assert.ok(found >= 0 && found + segment.length <= tailStart, `${label}: text between two spans changed`);
        pos = found + segment.length;
    }
}

/** @param {RawEntry} a @param {RawEntry} b */
function sameStored(a, b) {
    return a.method === b.method && a.crc32 === b.crc32 && a.compressedSize === b.compressedSize
        && a.uncompressedSize === b.uncompressedSize && a.compressed.equals(b.compressed);
}

/**
 * @param {Buffer} before @param {Buffer} after @param {DeclaredChanges} [declared]
 * @returns {{ before: RawEntry[], after: RawEntry[] }}
 */
function assertPackageDiff(before, after, declared = {}) {
    const { touched = [], added = [], removed = [], spans = {}, order = true } = declared;
    const a = readZipEntries(before);
    const b = readZipEntries(after);
    const afterByName = new Map(b.map((e) => [e.name, e]));
    const expected = [...a.map((e) => e.name).filter((n) => !removed.includes(n)), ...added].sort();
    assert.deepEqual(b.map((e) => e.name).sort(), expected, 'part names: only the declared additions and removals');
    const kept = a.map((e) => e.name).filter((n) => afterByName.has(n));
    assert.deepEqual(b.map((e) => e.name).filter((n) => kept.includes(n)), kept, 'entry order of the parts both packages hold');
    for (const entry of a) {
        const next = afterByName.get(entry.name);
        if (!next || touched.includes(entry.name)) continue;
        assert.ok(sameStored(entry, next), `${entry.name} changed but is not declared touched`);
    }
    const { parseXml } = /** @type {typeof import('../core/documents/ooxml/xmlSpans.mts')} */ (require('../core/documents/ooxml/xmlSpans.mts'));
    const { newOrderIssues } = require('./ooxmlOrderCheck');
    for (const name of [...touched, ...added]) {
        assert.ok(afterByName.has(name), `${name} is declared touched or added but missing`);
        if (!looksXml(name)) continue;
        const text = partText(after, name);
        parseXml(text, { partName: name });
        if (order) assert.deepEqual(newOrderIssues(touched.includes(name) ? partText(before, name) : null, text, name), [], `${name}: children out of schema order`);
    }
    for (const [name, list] of Object.entries(spans)) {
        assertOutsideSpansUnchanged(partText(before, name), partText(after, name), list, name);
    }
    return { before: a, after: b };
}

/**
 * @param {import('../core/documents/ooxml/package.mts').OoxmlPackage} pkg
 * @returns {string[]}
 */
function relationshipIssues(pkg) {
    const { sourcePartOf } = /** @type {typeof import('../core/documents/ooxml/rels.mts')} */ (require('../core/documents/ooxml/rels.mts'));
    /** @type {string[]} */
    const issues = [];
    for (const name of pkg.partNames()) {
        const source = sourcePartOf(name);
        if (source === null) continue;
        if (source !== '' && !pkg.hasPart(source)) issues.push(`${name} belongs to missing part ${source}`);
        for (const rel of pkg.relationships(source)) {
            if (rel.partName !== null && !pkg.hasPart(rel.partName)) issues.push(`${name} ${rel.id} targets missing ${rel.partName}`);
        }
    }
    return issues;
}

/**
 * @param {Buffer} buffer
 * @returns {Promise<string[]>}
 */
async function packageIssues(buffer) {
    const { openPackage } = /** @type {typeof import('../core/documents/ooxml/package.mts')} */ (require('../core/documents/ooxml/package.mts'));
    const pkg = await openPackage(buffer);
    /** @type {string[]} */
    const issues = [];
    const types = pkg.contentTypes();
    for (const name of pkg.partNames()) {
        if (name !== '[Content_Types].xml' && !pkg.contentType(name)) issues.push(`${name} has no content type`);
    }
    for (const o of types.overrides.values()) {
        if (!pkg.hasPart(o.partName)) issues.push(`Override for missing part ${o.partName}`);
    }
    return [...issues, ...relationshipIssues(pkg)];
}

/**
 * No issue in `buffer`, or none that `baseline` (the package before the edit) did not have
 * already: some generators leave a stale Override behind, which Office ignores.
 * @param {Buffer} buffer @param {Buffer} [baseline]
 */
async function assertPackageConsistent(buffer, baseline) {
    const known = new Set(baseline ? await packageIssues(baseline) : []);
    assert.deepEqual((await packageIssues(buffer)).filter((issue) => !known.has(issue)), []);
}

module.exports = { assertPackageDiff, assertOutsideSpansUnchanged, packageIssues, assertPackageConsistent, readZipEntries, partText };
