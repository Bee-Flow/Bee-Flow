/**
 * A sentence the server sends as a key with values (server: appStudio/goLive/say.mts), said in the
 * person's language. A value is text, a number, a sentence of its own (a role, a verb, the name of
 * a screen), which is said first, or a list of those, joined with ", ".
 */
import type { TranslateFn } from '@/hooks/useTranslation';

export type MsgValue = string | number | Msg | MsgValue[];
export interface Msg { key: string; values?: Record<string, MsgValue> }

export const isMsg = (v: unknown): v is Msg => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Msg).key === 'string';

/** One value in the person's language: a sentence said, a list joined with ", ". */
export function sayValue(t: TranslateFn, v: MsgValue): string {
    if (Array.isArray(v)) return v.map((x) => sayValue(t, x)).join(', ');
    return isMsg(v) ? sayMsg(t, v) : String(v);
}

/** The sentence of `msg` in the person's language; `fallback` (the server's English) when it has no key. */
export function sayMsg(t: TranslateFn, msg: Msg | null | undefined, fallback = ''): string {
    if (!isMsg(msg)) return fallback;
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(msg.values ?? {})) values[k] = sayValue(t, v);
    return t(msg.key, fallback || msg.key, values);
}
