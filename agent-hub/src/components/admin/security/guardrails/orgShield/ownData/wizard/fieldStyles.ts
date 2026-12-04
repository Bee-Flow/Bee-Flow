import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { FIELD } from '@/ui/fields';

/**
 * Class strings shared by the wizard's form fields, so every input looks the same: the kit's FIELD recipe
 * (a textarea drops its fixed height), a 14 px label and a 13 px hint.
 */
export const inputClass = cx(FIELD, 'w-full h-auto min-h-[var(--ui-height-control)] py-2');
export const labelClass = cx('block font-medium mb-1 text-[var(--ui-text)]', TEXT_MD);
export const helpClass = cx('mt-1 mb-0 text-[var(--ui-text-muted)]', TEXT_SM);
