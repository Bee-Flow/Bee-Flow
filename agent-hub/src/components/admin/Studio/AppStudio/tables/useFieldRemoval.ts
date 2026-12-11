// Removing a saved field in the table designer takes its values with it when the model is saved:
// asked first, with what goes. A field that was never saved holds nothing yet and goes at once.

import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ModelField } from './tablesManagerModel';

/** A saved field the list no longer holds (the list's Remove), or null for an add, a move or an edit. */
function removedSavedField(before: ModelField[], next: ModelField[], savedTypeById: ReadonlyMap<string | undefined, string>): ModelField | null {
    if (next.length >= before.length) return null;
    const stays = new Set(next.map((f) => f.id));
    return before.find((f) => f.id && savedTypeById.has(f.id) && !stays.has(f.id)) ?? null;
}

function removeFieldQuestion(t: TranslateFn, field: ModelField, kept?: string) {
    const name = field.name || field.key || t('studio_apps_tables.designer.this_field', 'this field');
    const goes = t('studio_apps_tables.designer.remove_field_saved', '“{field}” goes from the table when you save, with its values.', { field: name });
    return {
        title: t('studio_apps_tables.designer.remove_field_title', 'Remove “{field}”?', { field: name }),
        description: kept ? `${goes} ${kept}` : goes,
        confirmLabel: t('studio_apps_tables.designer.remove_field', 'Remove field'),
        cancelLabel: t('common.cancel', 'Cancel'),
        destructive: true,
    };
}

/** `kept`: where removed values go and until when, when the app is live (fieldChangeText keptText). */
export function useFieldRemoval(kept?: string) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    /** Applies the new field list: at once, or after a yes when it removes a saved field. */
    const apply = (before: ModelField[], next: ModelField[], savedTypeById: ReadonlyMap<string | undefined, string>, applyNext: () => void) => {
        const gone = removedSavedField(before, next, savedTypeById);
        if (!gone) { applyNext(); return; }
        void confirm(removeFieldQuestion(t, gone, kept)).then((ok) => { if (ok) applyNext(); });
    };
    return { apply, confirmDialog };
}
