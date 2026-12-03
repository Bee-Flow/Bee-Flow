/**
 * The text of an OpenDocument text file (.odt) or presentation (.odp), from its
 * content.xml: headings ("## "), paragraphs, list items, tables as "| a | b |"
 * lines, and per slide of a presentation a "## Slide N: <name>" section. Comments
 * (office:annotation) and the text kept for tracked deletions are left out.
 *
 * The package is opened with the zip guards (./zipGuard.js) and content.xml read
 * with a cap; the XML is walked with the span walker of ./ooxml/xmlSpans.mts
 * (saxes: no DOCTYPE, no external entities).
 */
import { createRequire } from 'node:module';
import { attributeValue, walkXml, type XmlElement } from './ooxml/xmlSpans.mts';

const nodeRequire = createRequire(import.meta.url);
const zipGuard = nodeRequire('./zipGuard.js') as typeof import('./zipGuard.js');

const SKIPPED = new Set(['annotation', 'tracked-changes', 'notes', 'note-citation']);

class OdfText {
    readonly blocks: string[] = [];
    slides = 0;
    private para: string[] | null = null;
    private heading = 0;
    private skip = 0;
    private row: string[] | null = null;
    private cell: string[] | null = null;

    open(el: XmlElement): void {
        if (this.skip || SKIPPED.has(el.local)) { this.skip += 1; return; }
        if (el.local === 'page' && el.prefix === 'draw') {
            this.slides += 1;
            const name = attributeValue(el, 'draw:name');
            this.blocks.push(`## Slide ${this.slides}${name && !name.startsWith('page') ? `: ${name}` : ''}`);
        } else if (el.local === 'table-row') this.row = [];
        else if (el.local === 'table-cell' && this.row) this.cell = [];
        else if (el.local === 'p' || el.local === 'h') {
            this.para = [];
            this.heading = el.local === 'h' ? Number(attributeValue(el, 'text:outline-level') || 1) : 0;
        } else this.inline(el);
    }

    private inline(el: XmlElement): void {
        if (!this.para || el.prefix !== 'text') return;
        if (el.local === 'line-break') this.para.push('\n');
        else if (el.local === 'tab') this.para.push('\t');
        else if (el.local === 's') this.para.push(' '.repeat(Math.min(Number(attributeValue(el, 'text:c') || 1), 50)));
    }

    text(value: string): void {
        if (!this.skip && this.para) this.para.push(value);
    }

    close(el: XmlElement): void {
        if (this.skip) { this.skip -= 1; return; }
        if ((el.local === 'p' || el.local === 'h') && this.para) this.endParagraph();
        else if (el.local === 'table-cell' && this.cell && this.row) { this.row.push(this.cell.join(' ')); this.cell = null; }
        else if (el.local === 'table-row' && this.row) {
            if (this.row.some((c) => c)) this.blocks.push(`| ${this.row.join(' | ')} |`);
            this.row = null;
        }
    }

    private endParagraph(): void {
        const line = (this.para ?? []).join('').trim();
        this.para = null;
        if (!line) return;
        if (this.cell) { this.cell.push(line); return; }
        this.blocks.push(this.heading > 0 ? `${'#'.repeat(Math.min(this.heading + 1, 6))} ${line}` : line);
    }
}

export interface OdfTextResult {
    text: string;
    kind: 'text' | 'presentation' | 'other';
    slides: number;
}

/** The text of an .odt or .odp package. Throws the zip guards' errors for a package they refuse. */
export async function extractOdfText(buffer: Buffer): Promise<OdfTextResult> {
    const limits = zipGuard.officePackageLimits();
    const { zip } = await zipGuard.openZipGuarded(buffer, limits);
    const mimeEntry = zip.file('mimetype');
    const mime = mimeEntry ? (await zipGuard.readEntryCapped(mimeEntry, { maxBytes: 200 })).toString('utf8').trim() : '';
    const content = zip.file('content.xml');
    if (!content) return { text: '', kind: 'other', slides: 0 };
    const xml = (await zipGuard.readEntryCapped(content, { maxBytes: limits.maxPartBytes })).toString('utf8');
    const walker = new OdfText();
    walkXml(xml, {
        open: (el) => walker.open(el),
        close: (el) => walker.close(el),
        node: (n) => { if (n.kind === 'text' || n.kind === 'cdata') walker.text(n.text); },
    }, { partName: 'content.xml' });
    const kind = mime.endsWith('.presentation') ? 'presentation' : mime.endsWith('.text') ? 'text' : 'other';
    return { text: walker.blocks.join('\n\n'), kind, slides: walker.slides };
}
