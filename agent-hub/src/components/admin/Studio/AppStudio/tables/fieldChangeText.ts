/**
 * What the safe field change and the restore points say, in the person's language: a refusal the
 * server sent as a key with values, what a switched change waits for (the end of the watch as a
 * time of day in their locale), where an open change stands (one line), the places that read a
 * field, and the date a restore point keeps its values until. Pure: no React.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, messageOf } from '@/utils/caughtError';
import { listDate, shortDate } from '@/utils/displayDates';

import { sayMsg, sayValue } from '../tests/sayMsg';
import type { Msg } from '../tests/sayMsg';
import type { FieldChangePlace, FieldChangeRow, FieldChangeWait } from './fieldChangeApi';
import type { GoLiveSaveRefusal } from './MigrationPreviewDialog';

/**
 * The check of a live app refused a restore (server: routes/studio/appDataRestore.mts answers it as
 * PUT /schema does): what the save dialog shows, or null for any other refusal.
 */
export function goLiveRefusalOf(err: unknown): GoLiveSaveRefusal | null {
    const body = errorBodyRecord(err);
    const code = typeof body?.code === 'string' ? body.code : '';
    const goLive = body?.goLive;
    if (!code.startsWith('golive.') || !goLive || typeof goLive !== 'object') return null;
    // The model the restore would save names it in a request for a second person.
    const model = (goLive as { model?: unknown }).model;
    return {
        code, sentence: typeof body?.error === 'string' ? body.error : '', goLive: goLive as GoLiveSaveRefusal['goLive'],
        ...(model && typeof model === 'object' ? { model: model as Record<string, unknown> } : {}),
    };
}

const isMsg = (v: unknown): v is Msg => !!v && typeof v === 'object' && typeof (v as Msg).key === 'string';

/**
 * A refusal of the change route, a restore or a row write in the person's language; the server's
 * English, or `fallback`, without a key. The key is on the body (`msg`), or in an HttpError's
 * `details` (a row write: appStudio/dataModel/rowWriteWords.mts).
 */
export function refusalText(t: TranslateFn, err: unknown, fallback: string): string {
    const body = errorBodyRecord(err);
    const english = messageOf(err, fallback);
    const details = body?.details;
    const msg = isMsg(body?.msg) ? body.msg : (details && typeof details === 'object' ? (details as { msg?: unknown }).msg : null);
    return isMsg(msg) ? sayMsg(t, msg, english) : english;
}

/** A moment as the person reads it: the time alone today, else the day and the time. */
export function momentText(iso: string, locale: string, now = new Date()): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    if (d.toDateString() !== now.toDateString()) return listDate(d, locale, { now });
    try {
        return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    } catch {
        // A locale Intl does not know: the day and the time in the default spelling.
        return listDate(d, locale, { now });
    }
}

/** The day a restore point keeps its values until, in the person's locale ("31 Dec 2026"). */
export function untilText(expiresAt: string | null | undefined, locale: string): string {
    return expiresAt ? shortDate(expiresAt, locale, { year: 'always' }) : '-';
}

/**
 * Where values a save takes away go: a restore point, until a day in the person's locale (or until
 * the app is removed), from which the table panel puts them back. `keepDays` null: not known yet;
 * false: this server keeps no restore point, the values are gone.
 */
export function keptText(t: TranslateFn, keepDays: number | null | false, locale: string, now = new Date()): string {
    if (keepDays === false) return t('studio_tests.kept_none', 'This server keeps no restore point of them: they are gone for good.');
    if (keepDays === 0) return t('studio_tests.kept_forever', 'They are kept in a restore point until the app is removed, and you can put them back from the table panel.');
    if (keepDays === null) return t('studio_tests.kept_plain', 'They are kept in a restore point, and you can put them back from the table panel.');
    const date = shortDate(new Date(now.getTime() + keepDays * 86_400_000), locale, { year: 'always' });
    return t('studio_tests.kept_until', 'They are kept in a restore point until {date}, and you can put them back from the table panel.', { date });
}

/** What a switched change waits for: the watch says until about when, in the person's time. */
function waitText(t: TranslateFn, wait: FieldChangeWait, locale: string, now = new Date()): string {
    if (wait.kind === 'watch' && wait.until) {
        return t('studio_tests.fc_wait_watch', 'Waiting for the watch of the publication, until about {time}.', { time: momentText(wait.until, locale, now) });
    }
    return sayMsg(t, wait.msg, wait.text);
}

/** A place by name ("Kanban on Deals"), and why the switch could not move it. */
export function placeText(t: TranslateFn, place: FieldChangePlace): string {
    const name = sayValue(t, place.name);
    return place.why ? `${name}: ${sayMsg(t, place.why)}` : name;
}

/** The one line that says where an open change stands. `names` gives a field's name by its id. */
export function changeStateText(t: TranslateFn, row: FieldChangeRow, names: (id: string) => string, locale: string, now = new Date()): string {
    const newField = `“${names(row.toFieldId)}”`;
    const field = `“${names(row.fromFieldId)}”`;
    if (row.step === 'switched') {
        const waits = row.status?.waits;
        if (waits) return waitText(t, waits, locale, now);
        return waits === null
            ? t('studio_tests.fc_state_ready', 'Everything is ready: finish the change. {field} then goes, and its values are kept in a restore point.', { field })
            : t('studio_tests.fc_step_switched', 'The draft reads the new field: publish, then finish');
    }
    switch (row.status?.fill) {
    case 'filled': return t('studio_tests.fc_state_filled', '{newField} is filled. Switch the draft to it.', { newField });
    case 'again': return t('studio_tests.fc_err_fill_again', '{newField} is not filled with the current rules: run the rules again from the table panel.', { newField });
    case 'failed': return t('studio_tests.fc_state_failed', 'Filling {newField} failed. Stop the change, or run the rules again from the table panel.', { newField });
    default: return t('studio_tests.fc_state_filling', 'A job is filling {newField} from {field}. This panel updates by itself.', { newField, field });
    }
}

/** The toast after the switch: what moved, and what it could not move. */
export function switchedText(t: TranslateFn, moved: FieldChangePlace[], unmoved: FieldChangePlace[]): string {
    const said = (list: FieldChangePlace[]) => list.map((p) => sayValue(t, p.name)).join(', ');
    const head = moved.length
        ? t('studio_tests.fc_switched_moved', 'The draft reads the new field now, in: {places}.', { places: said(moved) })
        : t('studio_tests.fc_switched_none', 'The draft reads the new field now.');
    return unmoved.length
        ? `${head} ${t('studio_tests.fc_switched_unmoved', 'Change these yourself before you finish: {places}.', { places: said(unmoved) })}`
        : `${head} ${t('studio_tests.fc_switched_next', 'Publish the app next.')}`;
}
