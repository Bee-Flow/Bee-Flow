/**
 * What a team run tells the person, as a sentence by key: why an agent did not finish, what the
 * run left for them. The run never writes such a sentence in English itself: it sends the key
 * with what goes into it, the card translates it (agent-hub chat/TeamRunCard.tsx), and the line
 * the server writes into the chat is said in the person's language here.
 *
 * A value may be a sentence by key itself (the name of the data agent, the reason inside "did not
 * finish"); text that comes from the builder's tools or the model (a tool's refusal, the title a
 * model gave a part) goes in as it is.
 *
 * The words are in i18n/defaults/<lang>/studio_team.
 */

import { sayTurnLine } from '../turnLine.mts';

export interface Msg {
    key: string;
    vars?: Record<string, string | number | Msg>;
}

/** A sentence of the run by its short name: `msg('why_rounds')` is `studio_team.why_rounds`. */
export function msg(name: string, vars?: Msg['vars']): Msg {
    return { key: `studio_team.${name}`, ...(vars ? { vars } : {}) };
}

const isMsg = (v: unknown): v is Msg => v !== null && typeof v === 'object' && typeof (v as Msg).key === 'string';

type Say = (locale: string | null | undefined, line: { key: string; vars?: Record<string, unknown> }) => Promise<string>;

/** The sentence in `locale`, with every value that is a sentence itself said first. */
export async function sayMsg(locale: string | null | undefined, m: Msg, say: Say = sayTurnLine): Promise<string> {
    const vars: Record<string, string | number> = {};
    for (const [name, value] of Object.entries(m.vars ?? {})) vars[name] = isMsg(value) ? await sayMsg(locale, value, say) : value;
    return say(locale, { key: m.key, vars });
}

/** The name of an agent for the person: a part by the title its plan gave it, the others by their kind. */
export function agentName(row: { kind: string; title: string }): string | Msg {
    return row.kind === 'build' ? row.title : msg(`kind_${row.kind}`);
}
