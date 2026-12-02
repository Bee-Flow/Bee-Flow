/**
 * What a built .docx contains, counted from the file itself: the facts the
 * chat may state about it. The model cannot see inside the file, so the tool
 * result carries this sentence and the model repeats it instead of guessing.
 */
import { createRequire } from 'node:module';

interface Zip {
    files: Record<string, unknown>;
    file(name: string): { async(kind: 'string'): Promise<string> } | null;
}
const nodeRequire = createRequire(import.meta.url);
const JSZip = nodeRequire('jszip') as { loadAsync(data: Buffer): Promise<Zip> };

export interface DocxFacts {
    pageSize: string;
    headings: number;
    lists: number;
    tables: number;
    tableRows: number;
    images: number;
    pageNumbers: boolean;
    footerText: string;
    headerText: string;
}

const PAGE_SIZES: Array<[string, number, number]> = [['A4', 11906, 16838], ['Letter', 12240, 15840], ['A3', 16838, 23811], ['Legal', 12240, 20160]];

function count(xml: string, pattern: RegExp): number {
    return (xml.match(pattern) || []).length;
}

function textOf(xml: string): string {
    const parts = [...xml.matchAll(/<(?:w:)?t(?:\s[^>]*)?>([^<]*)<\/(?:w:)?t>/g)].map((m) => m[1] || '');
    return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function describePageSize(documentXml: string): string {
    const m = /<(?:w:)?pgSz\b[^>]*>/.exec(documentXml);
    if (!m) return 'unknown page size';
    const w = Number(/w:w="(\d+)"/.exec(m[0])?.[1]);
    const h = Number(/w:h="(\d+)"/.exec(m[0])?.[1]);
    const [short, long] = w <= h ? [w, h] : [h, w];
    const known = PAGE_SIZES.find(([, pw, ph]) => Math.abs(pw - short) < 30 && Math.abs(ph - long) < 30);
    const name = known ? known[0] : `${Math.round(short / 56.7)} x ${Math.round(long / 56.7)} mm`;
    return w > h ? `${name} landscape` : name;
}

async function partsMatching(zip: Zip, prefix: string): Promise<string[]> {
    const names = Object.keys(zip.files).filter((n) => n.startsWith(prefix) && n.endsWith('.xml'));
    return Promise.all(names.map((n) => zip.file(n)!.async('string')));
}

export async function readDocxFacts(buffer: Buffer): Promise<DocxFacts> {
    const zip = await JSZip.loadAsync(buffer);
    const doc = await zip.file('word/document.xml')!.async('string');
    const footers = await partsMatching(zip, 'word/footer');
    const headers = await partsMatching(zip, 'word/header');
    const listIds = new Set([...doc.matchAll(/<(?:w:)?numId\s+(?:w:)?val="(\d+)"/g)].map((m) => m[1]));
    return {
        pageSize: describePageSize(doc),
        headings: count(doc, /<(?:w:)?pStyle\s+(?:w:)?val="Heading\d"/g),
        lists: listIds.size,
        tables: count(doc, /<(?:w:)?tbl>/g),
        tableRows: count(doc, /<(?:w:)?tr>/g),
        images: count(doc, /<(?:w:)?drawing>/g),
        pageNumbers: footers.some((x) => /(?:fldSimple[^>]*instr="\s*PAGE\b|<(?:w:)?instrText[^>]*>\s*PAGE\b)/.test(x)),
        footerText: footers.map(textOf).filter(Boolean).join(' ').slice(0, 80),
        headerText: headers.map(textOf).filter(Boolean).join(' ').slice(0, 80),
    };
}

function plural(n: number, noun: string): string {
    return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** One compact English sentence about the file; `aiNotice` is true when the AI-generated line was written. */
export function describeDocxFacts(facts: DocxFacts, opts: { aiNotice?: boolean } = {}): string {
    const parts = [facts.pageSize];
    parts.push(facts.headings ? plural(facts.headings, 'heading') : 'no headings');
    if (facts.tables) parts.push(`${plural(facts.tables, 'table')} (${plural(facts.tableRows, 'row')} in all)`);
    else parts.push('no tables');
    parts.push(facts.lists ? plural(facts.lists, 'list') : 'no lists');
    if (facts.images) parts.push(plural(facts.images, 'image'));
    parts.push(facts.pageNumbers ? 'page number in the footer' : 'no page numbers');
    if (facts.footerText) parts.push(`footer text "${facts.footerText}"`);
    if (facts.headerText) parts.push(`header text "${facts.headerText}"`);
    else parts.push('no header');
    if (opts.aiNotice) parts.push('AI-generated notice at the end');
    return parts.join(', ');
}
