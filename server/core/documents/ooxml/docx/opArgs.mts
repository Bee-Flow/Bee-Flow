/**
 * The arguments of a Word formatting or picture operation, read like the PowerPoint ones
 * (../pptx/opArgs.mts): a wrong field refuses the operation with a sentence naming the field, the
 * operation's signature and one example. SIGNATURES is what the tool description and the refusals
 * show.
 *
 *   const a = new WordArgs(op, i);
 *   const size = a.number('size', { min: 1, max: 400 });
 *   if (a.error) return { error: a.error };
 */
import { OpArgs } from '../pptx/opArgs.mts';

export const TARGET = 'refs:["p:<id>","p:<id>..p:<id>","t2!A1:B3"] | match:{style:"Normal"}|{heading:1|"any"}|{all:true}';
const RUN = 'font? (a face, or "major"/"minor" = the theme\'s heading/body font), size? (pt), color? (#hex or accent1..6/tx1), bold?, italic?, underline?';
const PARA = 'align?: left|center|right|justify, spaceBefore? (pt), spaceAfter? (pt), lineSpacing? (1 = single), indentLeft? (cm), firstLine? (cm, negative = hanging), keepWithNext?';

export const SIGNATURES: Readonly<Record<string, { sig: string; example: string }>> = Object.freeze({
    set_style: {
        sig: `set_style {style (id or name), ${RUN}, ${PARA}}`,
        example: '{"op":"set_style","style":"Normal","font":"minor","size":11,"spaceAfter":8,"lineSpacing":1.15}',
    },
    apply_style: { sig: `apply_style {${TARGET}, style}`, example: '{"op":"apply_style","refs":["p:1A2B0005"],"style":"Heading 2"}' },
    clear_direct_formatting: {
        sig: `clear_direct_formatting {${TARGET} (default every body paragraph), keep?: [bold, italic, underline, hyperlink, highlight, align] (default all but highlight)}`,
        example: '{"op":"clear_direct_formatting","match":{"all":true}}',
    },
    format_paragraph: { sig: `format_paragraph {${TARGET}, ${PARA}, pageBreakBefore?}`, example: '{"op":"format_paragraph","match":{"heading":1},"spaceBefore":18,"keepWithNext":true}' },
    format_runs: {
        sig: `format_runs {${TARGET} (default every body paragraph with find), find? (only this text in them, every match: a label such as "Aan:"; matchCase?, wholeWord?), ${RUN}, highlight?: yellow|green|none}`,
        example: '{"op":"format_runs","match":{"all":true},"find":"Onderwerp:","bold":true}',
    },
    set_theme: { sig: 'set_theme {colors?: {accent1..accent6, dk1, lt1, dk2, lt2: #hex}, fonts?: {major?, minor?}}', example: '{"op":"set_theme","fonts":{"major":"Georgia","minor":"Calibri"}}' },
    set_table_style: {
        sig: 'set_table_style {refs:["t2"] | tables:"all", style (e.g. "Table Grid", "Grid Table 1 Light", "Grid Table 4 Accent 1"), headerRow?, bandedRows?, firstColumn?, keepDirect? (default false: direct borders and cell shading go)}',
        example: '{"op":"set_table_style","tables":"all","style":"Grid Table 4 Accent 1","headerRow":true,"bandedRows":true}',
    },
    format_table: {
        sig: 'format_table {refs:["t2" | "t2!A1:D1"] | tables:"all", shading?: #hex|accent1..6|none, borders?: all|outside|inside|none | {color?, width? (pt)}, align?: left|center|right, width?: page|auto, cellAlign?: top|center|bottom, bold?}',
        example: '{"op":"format_table","refs":["t1!A1:D1"],"shading":"accent1","bold":true}',
    },
    set_page_setup: {
        sig: 'set_page_setup {sections?: "all"|1, size?: A4|Letter|Legal|A3|A5, orientation?: portrait|landscape, margins?: cm | {top?, right?, bottom?, left?}, header? (cm), footer? (cm)}',
        example: '{"op":"set_page_setup","size":"A4","orientation":"portrait","margins":2.5}',
    },
    insert_picture: {
        sig: 'insert_picture {after:"p:<id>" | header:true (the first section\'s page header), image: an image ref, width? (cm; default the picture\'s own size within the text width), align?: left|center|right}',
        example: '{"op":"insert_picture","header":true,"image":"logo.png","width":4,"align":"right"}',
    },
    replace_picture: {
        sig: 'replace_picture {picture: its id or name (styles view "pictures") | refs:["p:<id>"] (the paragraph holding it), image: an image ref, fit?: fill-frame|fit-frame}',
        example: '{"op":"replace_picture","picture":"1","image":"asset:img_1a2b"}',
    },
});

/** "Operation 3 (set_style): <problem> Signature: … Example: …". */
export function wordRefusal(name: string, i: number, problem: string): string {
    const s = SIGNATURES[name];
    return `Operation ${i} (${name}): ${problem}${s ? ` Signature: ${s.sig}. Example: ${s.example}` : ''}`;
}

export class WordArgs extends OpArgs {
    override fail(problem: string): undefined {
        if (!this.error) this.error = wordRefusal(this.name, this.i, problem);
        return undefined;
    }

    /** A length in cm (0 to `max`). */
    cm(key: string, max = 100, min = 0): number | undefined {
        return this.number(key, { min, max });
    }
}
