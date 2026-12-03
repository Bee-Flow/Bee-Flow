/**
 * The fields a document_write changes (./documentBuilderTools.js writeDocument).
 *
 *   writeUpdates(args, deck, stored)   { settings?, bodyHtml?, css? }
 *
 * A presentation has no stylesheet: its look is settings.deck, painted by the deck engine, so a css
 * write would be stored and never read; its body may come as `outline`.
 *
 * `settings.basedOn` (the chat file the document is made from, resolved by the server at
 * create_document with its storage key and hash, ./documentBasedOn.mts) is never taken from the
 * model: the stored one is kept, so a write with settings cannot drop or point it elsewhere and the
 * PDF's fact check keeps its source. A house style turned off for it stays off unless the write
 * says otherwise.
 */

type Settings = Record<string, unknown>;

export interface WriteArgs { settings?: Settings | null; bodyHtml?: unknown; outline?: unknown; css?: unknown }

/** The settings a write stores: the model's, with the stored basedOn (and its house style off) kept. */
export function keptSettings(written: Settings | null | undefined, stored: Settings | null | undefined): Settings {
    const { basedOn: _ignored, ...rest } = written ?? {};
    const before = stored ?? {};
    return {
        ...rest,
        ...(before.basedOn && !Object.hasOwn(rest, 'houseStyle') && before.houseStyle === false ? { houseStyle: false } : {}),
        ...(before.basedOn ? { basedOn: before.basedOn } : {}),
    };
}

export function writeUpdates(args: WriteArgs, deck: boolean, stored: Settings | null = null): { settings?: Settings; bodyHtml?: string; css?: string } {
    const updates: { settings?: Settings; bodyHtml?: string; css?: string } = {};
    if (args.settings) updates.settings = keptSettings(args.settings, stored);
    if (typeof args.bodyHtml === 'string') updates.bodyHtml = args.bodyHtml;
    else if (deck && typeof args.outline === 'string') updates.bodyHtml = args.outline;
    if (typeof args.css === 'string' && !deck) updates.css = args.css;
    return updates;
}
