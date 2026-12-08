/**
 * a2uiWidgetKit.mts: the building blocks of the domain widget tools (./a2uiWidgets.mts): reading the model's
 * (loosely typed) input defensively, and a small builder that turns a template into A2UI v1.0 messages on the
 * Bee Flow catalogue.
 *
 * A template adds components to a `Widget` and puts the figures it shows into the data model; the builder then
 * wraps the result in `createSurface` + `updateComponents` + `updateDataModel`, or, when the model asks to change
 * an earlier widget (`replaceSurfaceId`), in `updateComponents` + `updateDataModel` on that surface. The messages
 * are validated by the caller like any other `show_ui` call.
 */
import { A2UI_VERSION, isAllowedA2uiMediaUrl, type A2uiMessage } from '../../shared/a2ui/index.mjs';
import { BEEFLOW_CATALOG_ID } from './a2uiBeeflow.mts';

export const SHOW_UI_NOTE = 'The interface is shown to the user. Do not repeat its content in text. If it waits for the user to act (buttons, a form), end your turn with at most one short sentence.';

export type Comp = { id: string, component: string } & Record<string, unknown>;
export type Obj = Record<string, unknown>;

/** Raised by a template for input the model has to correct; the executor hands the text back to the model. */
export class WidgetInputError extends Error {}

// ── Reading the input ───────────────────────────────────────────────────────

export function isObj(v: unknown): v is Obj {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A trimmed string; '' for null, undefined or anything that is not text or a number. */
export function str(v: unknown, max = 400): string {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function num(v: unknown): number | null {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The objects of an array input, at most `max`. A missing list is empty; a list of the wrong kind is an error. */
export function objList(v: unknown, field: string, max: number): Obj[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new WidgetInputError(`${field} must be an array.`);
    return v.slice(0, max).map((item, i) => {
        if (!isObj(item)) throw new WidgetInputError(`${field}[${i}] must be an object.`);
        return item;
    });
}

export function strList(v: unknown, field: string, max: number): string[] {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new WidgetInputError(`${field} must be an array of strings.`);
    return v.slice(0, max).map((x) => str(x)).filter(Boolean);
}

export function required(value: string, field: string): string {
    if (!value) throw new WidgetInputError(`${field} is required.`);
    return value;
}

/** A media URL (https or /api/...), '' for none; anything else is an error naming the field. */
export function mediaUrl(v: unknown, field: string): string {
    const url = str(v, 2000);
    if (!url) return '';
    if (!isAllowedA2uiMediaUrl(url)) throw new WidgetInputError(`${field} must be an https:// URL or a /api/... path, exactly as a search result gave it.`);
    return url;
}

/** A link target: https only, and an address that parses (the caller may read its host). */
export function linkUrl(v: unknown, field: string): string {
    const url = str(v, 2000);
    if (!/^https:\/\/[^\s/?#]/i.test(url) || /[\s\\]/.test(url) || !URL.canParse(url)) throw new WidgetInputError(`${field} must be an https:// URL.`);
    return url;
}

// ── The widget builder ──────────────────────────────────────────────────────

export interface WidgetAction { label: string, event: string, primary: boolean }

export function readActions(v: unknown): WidgetAction[] {
    return objList(v, 'actions', 4).map((a, i) => ({
        label: required(str(a.label, 60), `actions[${i}].label`),
        event: required(str(a.event, 60), `actions[${i}].event`),
        primary: a.primary === true,
    }));
}

export interface WidgetSource { label: string, url: string }

export function readSources(v: unknown): WidgetSource[] {
    return objList(v, 'sources', 3).map((src, i) => ({
        label: required(str(src.label, 80), `sources[${i}].label`),
        url: linkUrl(src.url, `sources[${i}].url`),
    }));
}

export class Widget {
    readonly components: Comp[] = [];
    readonly data: Obj = {};
    private n = 0;

    /** Add a component under a readable, unique id and return the id. */
    add(kind: string, props: Obj = {}, hint = kind.toLowerCase()): string {
        const id = `${hint}_${this.n++}`;
        this.components.push({ id, component: kind, ...props });
        return id;
    }

    text(text: string, variant?: string): string {
        return this.add('Text', { text, ...(variant ? { variant } : {}) }, 'text');
    }

    title(text: string): string { return this.text(text, 'h2'); }
    caption(text: string): string { return this.text(text, 'caption'); }

    column(children: string[], extra: Obj = {}): string { return this.add('Column', { children, ...extra }); }
    row(children: string[], extra: Obj = {}): string { return this.add('Row', { children, ...extra }); }

    /** The row of buttons for the widget's `actions`; the context carries the widget's key data. */
    buttons(actions: WidgetAction[], context: Obj): string | null {
        if (actions.length === 0) return null;
        const ids = actions.map((a) => this.add('Button', {
            child: this.text(a.label),
            variant: a.primary ? 'primary' : 'default',
            action: { event: { name: a.event, context } },
        }, 'button'));
        return this.row(ids);
    }

    /** A quiet line of source links at the end of the root Column (nothing when there are none). */
    appendSources(sources: WidgetSource[]): void {
        if (sources.length === 0) return;
        const root = this.components.find((c) => c.id === 'root');
        if (!root || !Array.isArray(root.children)) return;
        const links = sources.map((src) => this.add('Button', {
            child: this.caption(src.label),
            variant: 'borderless',
            action: { functionCall: { '@call': 'openUrl', args: { url: src.url } } },
        }, 'source'));
        (root.children as string[]).push(this.row([this.add('Icon', { name: 'link' }), ...links], { align: 'center' }));
    }

    /** The root: a Column of the given children (null entries are skipped). */
    finish(children: Array<string | null | false>): void {
        this.components.push({ id: 'root', component: 'Column', children: children.filter((c): c is string => !!c) });
    }
}

/**
 * The messages for a widget: a new surface, or, with `replaceSurfaceId`, the new content of that surface.
 * `freeId` is the surface id for a new widget (unique in the conversation).
 */
export function widgetMessages(w: Widget, surfaceId: string, replace: boolean): A2uiMessage[] {
    const head: A2uiMessage[] = replace ? [] : [{ version: A2UI_VERSION, createSurface: { surfaceId, catalogId: BEEFLOW_CATALOG_ID } } as A2uiMessage];
    return [
        ...head,
        { version: A2UI_VERSION, updateComponents: { surfaceId, components: w.components } } as A2uiMessage,
        { version: A2UI_VERSION, updateDataModel: { surfaceId, path: '/', value: w.data } } as A2uiMessage,
    ];
}

/** A surface id for `kind` that the conversation has not used yet ("forecast_1", "forecast_2", ...). */
export function freeSurfaceId(kind: string, taken: (id: string) => boolean): string {
    for (let i = 1; i < 1000; i++) if (!taken(`${kind}_${i}`)) return `${kind}_${i}`;
    return `${kind}_${Date.now()}`;
}
