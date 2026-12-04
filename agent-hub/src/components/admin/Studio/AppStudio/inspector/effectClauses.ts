import type { ActionStep } from '../flow/stepCatalog';

/** A sentence names this many steps; the rest is counted, not described. */
export const MAX_CLAUSES = 4;

/** One thing an action does: a step, or null for an id that points at no action. */
export type Item = ActionStep | null;

/** Pure state steps: they only speak when nothing else in the action would. */
const BOOKKEEPING = new Set(['set_variable', 'refresh', 'set_form_field', 'set_ui', 'focus', 'scroll_to']);

/** What an author cares about most when only four steps fit: data written, people told, decisions, AI, other automations, screens. */
const MEANINGFUL = new Set([
    'create_record', 'update_record', 'delete_record', 'transaction', 'send_email', 'toast', 'request_approval', 'await_approval',
    'ai_extract', 'ai_generate', 'ai_browse', 'kb_query', 'run_automation', 'navigate', 'open_modal', 'generate_file',
    'generate_document', 'generate_presentation', 'fill_document', 'http_request', 'download_file',
]);

const isBookkeeping = (item: Item): boolean => !!item && BOOKKEEPING.has(item.kind);

/** The steps to name, in run order, and the ones left out. Bookkeeping is dropped when anything else is there. */
export function pickClauses(items: Item[]): { shown: Item[]; rest: Item[] } {
    const speaking = items.filter((item) => !isBookkeeping(item));
    const pool = speaking.length > 0 ? speaking : items;
    if (pool.length <= MAX_CLAUSES) return { shown: pool, rest: [] };
    const rank = pool
        .map((item, index) => ({ index, score: !item || MEANINGFUL.has(item.kind) ? 1 : 0 }))
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, MAX_CLAUSES)
        .map((r) => r.index)
        .sort((a, b) => a - b);
    const chosen = new Set(rank);
    return { shown: pool.filter((_, i) => chosen.has(i)), rest: pool.filter((_, i) => !chosen.has(i)) };
}
