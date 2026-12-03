/**
 * The chips on a message that was sent with a selection from the file beside the chat ("Slide 3 · Title",
 * "Sheet1 · B2", "Page 1 · “Total incl. VAT…”", "Page 2 · area"), read the same live and after a reload.
 *
 * A live message keeps the items as the panel had them. A stored one keeps their refs, the role of each
 * (server usecases/ai/directChat/fileSelection.mts) and the first words of a quote; this puts those back
 * together as items, so the chip names what it named when it was sent: the kind of thing, and the words
 * that identified it.
 */
import { selectionChips, storedItems } from '../sideFile/selectionChips';
import type { TranslateFn } from '@/hooks/useTranslation';

interface StoredSelection { name?: unknown; items?: unknown; roles?: unknown; labels?: unknown; selected?: unknown }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The role a stored row gives a ref, in the words the chips use (a single cell is cells, like a range). */
const roleOf = (roles: Record<string, unknown>, ref: string): string => {
    const role = roles[ref];
    return role === 'cell' ? 'cells' : typeof role === 'string' ? role : '';
};

/** The items of a stored selection, with what the chips need of a quote put back. */
function itemsOf(stored: StoredSelection | undefined) {
    if (!stored || Array.isArray(stored.selected) || !Array.isArray(stored.items)) return storedItems(stored);
    const roles = isRecord(stored.roles) ? stored.roles : {};
    const labels = isRecord(stored.labels) ? stored.labels : {};
    const lower = typeof stored.name === 'string' ? stored.name.toLowerCase() : '';
    const onPage = lower.endsWith('.pdf');
    // A ref without "!" on a workbook is a whole sheet (its name), whatever role a stored row kept for it.
    const workbook = lower.endsWith('.xlsx') || lower.endsWith('.xlsm');
    const selected = stored.items.filter((ref): ref is string => typeof ref === 'string').map((ref) => {
        const role = roleOf(roles, ref);
        const quote = typeof labels[ref] === 'string' ? { quote: labels[ref] as string } : {};
        const sheet = workbook && !ref.includes('!');
        return { ref, role: sheet ? 'sheet' : role || (ref.endsWith('/bg') ? 'slide' : ref.includes('!') ? 'cells' : ''), ...quote, ...(role === 'quote' && onPage ? { onPage: true } : {}) };
    });
    return storedItems({ selected });
}

/** The chips a sent message shows for its selection. */
export function sentSelectionChips(stored: StoredSelection | undefined, t: TranslateFn): { id: string; label: string }[] {
    return selectionChips(itemsOf(stored), t).map((c) => ({ id: c.refs.join(' '), label: c.label }));
}
