import { MAX_FIELDS_PER_TABLE } from '@/components/admin/Studio/Datatables/datatableDisplay';
import type { DraftField } from '@/api/studioDerive';
import type { ModelTable } from '../tablesManagerModel';

/**
 * The fields of the table being designed that a rule try-out may fill (POST …/derive/try
 * `fields`). The server adds the ones it does not have yet; it takes only plain fields with a
 * key, so a relation, a computed field and a field still without a key stay home (a blank key
 * would refuse the whole try-out), and never more than a table can hold.
 */
export function previewFieldsOf(table: ModelTable | undefined): DraftField[] {
    const out: DraftField[] = [];
    for (const f of table?.fields || []) {
        const key = String(f.key ?? '').trim();
        if (!key || f.type === 'relation' || f.type === 'computed') continue;
        out.push({ key, type: String(f.type), name: String(f.name || key) });
        if (out.length >= MAX_FIELDS_PER_TABLE) break;
    }
    return out;
}
