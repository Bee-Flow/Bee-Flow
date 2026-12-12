// A refusal of a building route in the person's language: the server's sentence by its key when it
// sends one (`details.msg`), else a sentence for its code, else its English line.

import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, errorCode, messageOf } from '@/utils/caughtError';
import { sayMsg } from '../tests/sayMsg';
import type { Msg } from '../tests/sayMsg';

/** The codes of building with others, each with its sentence. */
const CODE_WORDS: Record<string, [string, string]> = {
    owner_only: ['studio_builders.owner_only', 'Only the owner of this app can do that.'],
    no_longer_builder: ['studio_builders.no_longer_builder', 'You no longer build this app.'],
    part_conflict: ['studio_builders.confirm_stale', 'This part changed after the builder made this change. Turn it down and ask them to make it again.'],
    already_decided: ['studio_builders.already_decided', 'Someone already decided this change.'],
    change_moved: ['studio_builders.change_moved', 'The builder added to this change since you opened it. Look at it again before you decide.'],
    migration_failed: ['studio_builders.confirm_migration_failed', 'The stored rows could not be changed to fit this change. Nothing was changed.'],
    no_such_object: ['studio_builders.confirm_no_table', 'This change belongs to a table that is not in the data model any more.'],
    app_busy: ['studio_builders.confirm_busy', 'Others are saving the data model right now. Try again in a moment.'],
};

/** The refusal a person hears once they no longer build the app (taken off its builders, or left). */
export function isLostAccess(err: unknown): boolean {
    return errorBodyRecord(err)?.code === 'no_longer_builder' || errorCode(err) === 'no_longer_builder';
}

const isMsg = (v: unknown): v is Msg => !!v && typeof v === 'object' && typeof (v as { key?: unknown }).key === 'string';

/** What a refused request says to the person, in their language where the server or its code allows. */
export function errorText(err: unknown, t: TranslateFn, fallback: string): string {
    const body = errorBodyRecord(err);
    const details = body?.details;
    const msg = isMsg(body?.msg) ? body.msg : details && typeof details === 'object' && isMsg((details as { msg?: unknown }).msg) ? (details as { msg: Msg }).msg : null;
    if (msg) return sayMsg(t, msg, messageOf(err, fallback));
    const code = typeof body?.code === 'string' ? body.code : '';
    const words = Object.hasOwn(CODE_WORDS, code) ? CODE_WORDS[code] : null;
    if (words) return t(words[0], words[1]);
    // A data model the change would make invalid: the rule it breaks is the server's own line.
    if (Array.isArray(body?.errors)) return t('studio_builders.confirm_invalid', 'This change would make the data model invalid, so it cannot be applied. Turn it down and tell the builder why.');
    return messageOf(err, fallback);
}
