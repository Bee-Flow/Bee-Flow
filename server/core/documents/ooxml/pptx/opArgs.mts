/**
 * The arguments of a PowerPoint operation, checked one field at a time. A field
 * that is wrong refuses the operation with a sentence that names the field, the
 * operation's whole signature and one example, so the model can correct the
 * call without another lookup.
 *
 *   const a = new OpArgs(op, i);
 *   const size = a.number('size', { min: 1, max: 400 });
 *   if (a.error) return { error: a.error };
 *
 * SIGNATURES holds the compact signature and an example per operation; the tool
 * description (integrations/officeFileToolDefs.mts) shows the common ones in full.
 */
import { parseColor, UNITS, type Color, type EmuBox, type LineSpec, type Unit } from './drawingXml.mts';

const TARGET = 'refs:["s2/7"] | slides:"2-8"|"all" + match:{role|name|placeholder}';

export const SIGNATURES: Readonly<Record<string, { sig: string; example: string }>> = Object.freeze({
    replace_text: { sig: 'replace_text {find, replace, matchCase?, wholeWord?, scope?: slides|notes|all}', example: '{"op":"replace_text","find":"2023","replace":"2024"}' },
    set_shape_text: { sig: 'set_shape_text {slide, shape (id or name), paragraphs:[text]}', example: '{"op":"set_shape_text","slide":9,"shape":"2","paragraphs":["Questions?"]}' },
    set_notes: { sig: 'set_notes {slide, text}', example: '{"op":"set_notes","slide":3,"text":"Mention the timeline"}' },
    format_text: {
        sig: `format_text {${TARGET}, paragraphs?:[1,2], font?, size? (pt), color? (#hex or theme slot accent1..6/tx1/bg1…), bold?, italic?, underline?, align?: left|center|right|justify, spaceBefore? (pt), spaceAfter? (pt), lineSpacing? (1 = single), bullet?: none|char|number|inherit, level?: 0-8}`,
        example: '{"op":"format_text","slides":"2-9","match":{"role":"title"},"size":36,"color":"accent1","bold":true}',
    },
    set_fill_line: {
        sig: `set_fill_line {${TARGET}, fill?: #hex|theme slot|none, transparency?: 0-1, line?: {color?, width? (pt), dash?: solid|dash|dot|lgDash} | "none"}`,
        example: '{"op":"set_fill_line","refs":["s2/4"],"fill":"accent1","line":"none"}',
    },
    set_geometry: {
        sig: `set_geometry {${TARGET}, x?, y?, w?, h?, unit?: pct|cm|emu (default pct of the slide), keepAspect? (pictures, default true), allowOutside?}`,
        example: '{"op":"set_geometry","slides":"2-8","match":{"role":"picture"},"x":55,"y":25,"w":40,"h":60}',
    },
    copy_geometry: {
        sig: `copy_geometry {from:"s2/3", ${TARGET}, keepAspect? (pictures, default true)}`,
        example: '{"op":"copy_geometry","from":"s2/3","slides":"3-8","match":{"role":"body"}}',
    },
    align: {
        sig: `align {${TARGET}, edge: left|right|top|bottom|hcenter|vcenter, to?: slide|margins|each-other, margin? (cm, default 1.27)}`,
        example: '{"op":"align","slides":"2-8","match":{"role":"title"},"edge":"left","to":"margins"}',
    },
    distribute: { sig: `distribute {${TARGET}, direction: horizontal|vertical}`, example: '{"op":"distribute","slides":"4","match":{"role":"picture"},"direction":"horizontal"}' },
    add_shape: {
        sig: 'add_shape {slides, kind: rect|roundRect|ellipse|textbox|line, box:{x,y,w,h}, unit?, fill?, line?, transparency?, text?, textPerSlide?:{"2":"1956"}, font?, size?, color?, bold?, italic?, align?, anchor?: top|middle|bottom, name?, z?: front|back}',
        example: '{"op":"add_shape","slides":"2-3","kind":"roundRect","box":{"x":5,"y":3,"w":10,"h":6},"fill":"accent1","textPerSlide":{"2":"1956","3":"1964"},"size":12,"bold":true,"color":"#FFFFFF"}',
    },
    set_background: {
        sig: 'set_background {slides?: "all"|"2-9", fill?: #hex|theme slot, image?: an image ref (asset:img_… or an attached image name), transparency?: 0-0.8, hideMasterShapes?}',
        example: '{"op":"set_background","slides":"all","image":"asset:img_1a2b"}',
    },
    replace_picture: {
        sig: `replace_picture {${TARGET}, image: an image ref, fit?: fill-frame|fit-frame}`,
        example: '{"op":"replace_picture","refs":["s3/4"],"image":"asset:img_1a2b"}',
    },
    add_picture: {
        sig: 'add_picture {slides, image: an image ref, box:{x,y,w,h}, unit?, fit?: contain|cover, z?: front|back, name?}',
        example: '{"op":"add_picture","slides":"5","image":"asset:img_1a2b","box":{"x":55,"y":20,"w":40,"h":60}}',
    },
    set_slide_layout: { sig: 'set_slide_layout {slides, layout: name, resetPlaceholders?}', example: '{"op":"set_slide_layout","slides":"9","layout":"Title Only"}' },
    add_slide: {
        sig: 'add_slide {after (slide number, 0 = at the start), slide? (the slide whose layout and look the new one copies; default the slide at "after"), title?, body?: [point], shapes?: [{shape, paragraphs}]}',
        example: '{"op":"add_slide","after":2,"slide":2,"title":"Nadelen","body":["Minder contact","Afleiding thuis","Lastiger inwerken"]}',
    },
    duplicate_slide: { sig: 'duplicate_slide {slide, after?, title?, body?, shapes?}', example: '{"op":"duplicate_slide","slide":4,"after":4}' },
    set_theme: {
        sig: 'set_theme {colors?: {accent1..accent6, dk1, lt1, dk2, lt2: #hex}, fonts?: {major?, minor?}}',
        example: '{"op":"set_theme","colors":{"accent1":"#0F766E"},"fonts":{"major":"Georgia"}}',
    },
});

/** "Operation 3 (format_text): <problem> Signature: … Example: …". */
export function refusal(name: string, i: number, problem: string): string {
    const s = SIGNATURES[name];
    return `Operation ${i} (${name}): ${problem}${s ? ` Signature: ${s.sig}. Example: ${s.example}` : ''}`;
}

export class OpArgs {
    readonly op: Record<string, unknown>;
    readonly i: number;
    error: string | null = null;

    constructor(op: Record<string, unknown>, i: number) {
        this.op = op;
        this.i = i;
    }

    get name(): string {
        return String(this.op.op);
    }

    fail(problem: string): undefined {
        if (!this.error) this.error = refusal(this.name, this.i, problem);
        return undefined;
    }

    /** The refusal of the operation (the first problem found wins). */
    refuse(problem: string): { error: string } {
        this.fail(problem);
        return { error: this.error as string };
    }

    has(key: string): boolean {
        return this.op[key] !== undefined && this.op[key] !== null;
    }

    number(key: string, range: { min?: number; max?: number } = {}): number | undefined {
        if (!this.has(key)) return undefined;
        const raw = this.op[key];
        const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
        if (typeof value !== 'number' || !Number.isFinite(value)) return this.fail(`"${key}" must be a number.`);
        if ((range.min !== undefined && value < range.min) || (range.max !== undefined && value > range.max)) {
            return this.fail(`"${key}" must be from ${range.min ?? '-∞'} to ${range.max ?? '∞'}; it is ${value}.`);
        }
        return value;
    }

    boolean(key: string): boolean | undefined {
        if (!this.has(key)) return undefined;
        const v = this.op[key];
        if (typeof v === 'boolean') return v;
        return this.fail(`"${key}" must be true or false.`);
    }

    text(key: string, options: { required?: boolean } = {}): string | undefined {
        const v = this.op[key];
        if (typeof v === 'string' && v.trim()) return v;
        if (v === undefined || v === null) return options.required ? this.fail(`"${key}" is needed.`) : undefined;
        return this.fail(`"${key}" must be text.`);
    }

    oneOf<T extends string>(key: string, values: readonly T[], options: { required?: boolean } = {}): T | undefined {
        const v = this.op[key];
        if (v === undefined || v === null) return options.required ? this.fail(`"${key}" is needed: one of ${values.join(', ')}.`) : undefined;
        if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T;
        return this.fail(`"${key}" must be one of ${values.join(', ')}.`);
    }

    color(key: string, options: { none?: boolean } = {}): Color | 'none' | undefined {
        const v = this.op[key];
        if (v === undefined || v === null) return undefined;
        if (options.none && v === 'none') return 'none';
        return parseColor(v) ?? this.fail(`"${key}" must be a colour as "#RRGGBB" or a theme slot (accent1..accent6, tx1, tx2, bg1, bg2, dk1, lt1, dk2, lt2)${options.none ? ', or "none"' : ''}.`);
    }

    unit(): Unit {
        return this.oneOf('unit', UNITS) ?? 'pct';
    }

    /** A box {x?, y?, w?, h?} of numbers; `full` asks for all four. */
    box(key: string, options: { full?: boolean } = {}): Partial<EmuBox> | undefined {
        const v = this.op[key];
        if (v === undefined || v === null) return options.full ? this.fail(`"${key}" is needed as {x, y, w, h}.`) : undefined;
        if (typeof v !== 'object' || Array.isArray(v)) return this.fail(`"${key}" must be {x, y, w, h}.`);
        const raw = v as Record<string, unknown>;
        const given = (['x', 'y', 'w', 'h'] as const).filter((k) => raw[k] !== undefined);
        if (options.full && given.length < 4) return this.fail(`"${key}" needs x, y, w and h.`);
        const wrong = given.find((k) => typeof raw[k] !== 'number' || !Number.isFinite(raw[k]));
        if (wrong) return this.fail(`"${key}.${wrong}" must be a number.`);
        const out = Object.fromEntries(given.map((k) => [k, raw[k] as number])) as Partial<EmuBox>;
        if ((out.w !== undefined && out.w <= 0) || (out.h !== undefined && out.h <= 0)) return this.fail(`"${key}" needs a width and height above 0.`);
        return out;
    }

    /** A line: "none", or {color?, width?, dash?}. */
    line(key: string): LineSpec | 'none' | undefined {
        const v = this.op[key];
        if (v === undefined || v === null) return undefined;
        if (v === 'none') return 'none';
        if (typeof v !== 'object' || Array.isArray(v)) return this.fail(`"${key}" must be "none" or {color?, width?, dash?}.`);
        const raw = v as Record<string, unknown>;
        const out: LineSpec = {};
        if (raw.color !== undefined) {
            const c = parseColor(raw.color);
            if (!c) return this.fail(`"${key}.color" must be "#RRGGBB" or a theme slot.`);
            out.color = c;
        }
        if (raw.width !== undefined) {
            if (typeof raw.width !== 'number' || !(raw.width >= 0) || raw.width > 100) return this.fail(`"${key}.width" must be points from 0 to 100.`);
            out.widthPt = raw.width;
        }
        if (raw.dash !== undefined) {
            if (typeof raw.dash !== 'string' || !DASHES.includes(raw.dash)) return this.fail(`"${key}.dash" must be one of ${DASHES.join(', ')}.`);
            out.dash = raw.dash;
        }
        return out;
    }
}

const DASHES = ['solid', 'dash', 'dot', 'lgDash', 'dashDot', 'sysDash', 'sysDot'];

export const ALIGN_VALUES = Object.freeze({ left: 'l', center: 'ctr', right: 'r', justify: 'just' } as const);
export const ANCHOR_VALUES = Object.freeze({ top: 't', middle: 'ctr', bottom: 'b' } as const);
