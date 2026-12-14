/**
 * A screen an anonymous visitor can open whose parts read a table the reserved role `public` may
 * not read: the visitor gets an error in that place instead of the rows. One line per screen and
 * table, to acknowledge, naming both by the names a person gave them. Pure: the access contract of
 * the draft says what the visitor opens and reads (./accessContract.mts).
 */

import { bindingsIn, indexTables, tableKeyOf, textOf, walkNodes } from './defWalk.mts';
import type { AccessContract } from './accessContract.mts';
import type { GateLine } from './judge.mts';
import { PUBLIC_ROLE, screenValue, tableValue } from './names.mts';
import type { NameBook } from './names.mts';
import { say } from './say.mts';

/** The lines of a draft: see the header. */
export function publicReadLines(def: unknown, model: unknown, contract: AccessContract, book: NameBook): GateLine[] {
    const role = contract.roles[PUBLIC_ROLE];
    if (!role) return [];
    const open = new Set(role.screens);
    const tables = indexTables(model);
    const seen = new Set<string>();
    const out: GateLine[] = [];
    walkNodes(def, ({ screenId, node }) => {
        if (!open.has(screenId)) return;
        for (const { binding } of bindingsIn(node.props)) {
            const table = tables.byRef.get(textOf(binding.tableId));
            if (!table) continue;
            const key = tableKeyOf(table);
            const subject = `${screenId}:${key}`;
            if (seen.has(subject) || role.tables[key]?.read !== 'none') continue;
            seen.add(subject);
            const words = say('studio_golive.public_screen_unreadable', { screen: screenValue(screenId, book), table: tableValue(key, book) });
            out.push({ key: `public_unreadable:${subject}`, code: 'public_unreadable', need: 'ack', role: PUBLIC_ROLE, subject, text: words.text, msg: words.msg });
        }
    });
    return out;
}
