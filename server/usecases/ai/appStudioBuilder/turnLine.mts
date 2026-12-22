/**
 * App Studio Builder: a line the server itself writes into the chat (the app was saved, a pause
 * between phases, a repeated refusal, a model that cannot see images), in the language the person
 * reads Bee Flow in (i18n/personLocale.mts), and kept in the saved reply so the chat reads the same
 * after a reload. The words are in i18n/defaults/<lang>/studio_builder_lines.
 */

import { createRequire } from 'node:module';
import type { BuilderTurn } from './turnClosing.js';

const nodeRequire = createRequire(import.meta.url);
type Translate = (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string>;
const { translate, normaliseLocale, fill } = nodeRequire('../../../i18n/translate') as {
    translate: Translate; normaliseLocale(l: string | null | undefined): string; fill(text: string, vars?: Record<string, unknown>): string;
};

type Send = (event: string, data: Record<string, unknown>) => void;
export type TurnLine = { key: string; vars?: Record<string, unknown> };

/** The sentence of `line` in `locale`: English straight from the defaults, any other language through the catalogue. */
export async function sayTurnLine(locale: string | null | undefined, line: TurnLine, getTranslate: () => Translate = () => translate): Promise<string> {
    const vars = line.vars ?? {};
    if (normaliseLocale(locale) === 'en') {
        const english = (nodeRequire('../../../i18n/defaults/en') as { GUI_DEFAULTS: Record<string, string> }).GUI_DEFAULTS[line.key];
        return typeof english === 'string' ? fill(english, vars) : line.key;
    }
    return getTranslate()(String(locale), line.key, vars);
}

/**
 * The sentence of a tool refusal that carries its key (`msg`, as the owner-only refusal does), in
 * the person's language, for the step row they read; the model keeps the English `error`. Null for
 * a result that is no such refusal.
 */
export async function refusalInPersonLanguage(result: unknown, locale: string | null | undefined, getTranslate: () => Translate = () => translate): Promise<string | null> {
    const r = result !== null && typeof result === 'object' ? result as Record<string, unknown> : null;
    const msg = r && r.error && r.msg !== null && typeof r.msg === 'object' ? r.msg as { key?: unknown; values?: unknown } : null;
    if (!msg || typeof msg.key !== 'string') return null;
    const vars = msg.values !== null && typeof msg.values === 'object' ? msg.values as Record<string, unknown> : {};
    return sayTurnLine(locale, { key: msg.key, vars: vars as TurnLine['vars'] }, getTranslate);
}

/** Says `line` in the chat and keeps it in the reply the snapshot saves (`proseParts`). */
export async function sendTurnLine(send: Send, proseParts: string[] | null | undefined, locale: string | null | undefined, line: TurnLine): Promise<void> {
    const content = await sayTurnLine(locale, line);
    send('message', { content });
    proseParts?.push(content);
}

type RepeatedStop = { name: string; error: string; alreadyAdded: { added?: Array<{ type?: string; id?: string }> } | null; streak?: number };

/**
 * What the person reads when the repeat ladder ends the turn (buildTools.js). Two wordings: a
 * change the builder REFUSED three times, and (2026-09-13) a batch the model kept resending after
 * it had landed: those components exist once, and saying "refused" about them would be false.
 */
export function repeatedStopLine(stop: RepeatedStop): TurnLine {
    const added = stop.alreadyAdded ? stop.alreadyAdded.added ?? [] : null;
    if (added) {
        const list = `${added.slice(0, 8).map((a) => `${String(a.type)} ${String(a.id)}`).join(', ')}${added.length > 8 ? ', …' : ''}`;
        return { key: 'studio_builder_lines.repeated_added', vars: { list } };
    }
    const { labelForTool } = nodeRequire('./toolCallEvents') as { labelForTool(name: string): string };
    const vars = { tool: labelForTool(stop.name), reason: stop.error, count: stop.streak };
    return { key: stop.streak ? 'studio_builder_lines.repeated_streak' : 'studio_builder_lines.repeated_same', vars };
}

/** Only report a preview that was actually refused. Using the last available
 * preview successfully is not a failure. Never relay raw browser diagnostics. */
export async function reportPreviewBlock(
    turn: Pick<BuilderTurn, 'previewNotice'>,
    ctx: { send: Send; locale?: string | null; proseParts?: string[] },
    name: string, result: unknown,
) {
    if (name !== 'app_screenshot' && name !== 'app_code_render') return;
    if (!result || typeof result !== 'object') return;
    const r = result as Record<string, unknown>;
    if (r.error || r._screenshotDataUrl || r.previewRepeated || r.previewEmpty) return;
    const { TURN_RENDERS_SPENT } = nodeRequire('../../../appStudio/screenRenderer.mts') as typeof import('../../../appStudio/screenRenderer.mts');
    const reason = r.content === TURN_RENDERS_SPENT ? 'limit' : r.previewReserved ? 'reserved' : 'unavailable';
    if (turn.previewNotice === reason || turn.previewNotice === 'limit') return;
    turn.previewNotice = reason;
    await sendTurnLine(ctx.send, ctx.proseParts, ctx.locale, { key: 'studio_visual_turn.preview_' + reason });
}
