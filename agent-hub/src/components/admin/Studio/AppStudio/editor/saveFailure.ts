/**
 * Why an autosave did not land, as a kind the header can say in plain words. The save path used
 * to hand the person whatever text it had: an English sentence written in the hook, the server's
 * status text or a browser error ("Failed to fetch"). A rejected definition says so in the
 * person's language too; the validator's own sentences stay in the notices list behind it.
 *
 *   offline        the server could not be reached        Retry
 *   server         the server failed                       Retry
 *   too_large      the app is over the size it may have    (remove something first)
 *   refused        the server refused for another reason   Retry
 *   invalid        something in the app must be fixed      (the notices list says what)
 *   conflict       someone else saved the app meanwhile    Choose (reopens the conflict dialog)
 *   part_conflict  someone else changed a part             Choose (reopens the choice per part)
 *   managed        a Solution stage manages the app        (cannot be changed here)
 *   lost_access    this person no longer builds the app    (the editor says so, with a way out)
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorCode, errorStatus } from '@/utils/caughtError';
import { isLostAccess } from '../collab/errorText';

export type SaveFailureKind = 'offline' | 'server' | 'too_large' | 'refused' | 'invalid' | 'conflict' | 'part_conflict' | 'managed' | 'lost_access';

/** The kind of a save that threw (the expected refusals come back as values, see studioAppsApi.saveDefinition). */
export function saveFailureKindOf(err: unknown): SaveFailureKind {
    const status = errorStatus(err);
    if (isLostAccess(err)) return 'lost_access';
    if (status === 413 || errorCode(err) === 'definition_too_large') return 'too_large';
    if (status === undefined || status === 0) return 'offline';
    if (status >= 500) return 'server';
    return 'refused';
}

/** Whether trying the same save again can help (the other kinds need the person to do something first). */
export function saveFailureRetryable(kind: SaveFailureKind | null | undefined): boolean {
    return kind === 'offline' || kind === 'server' || kind === 'refused';
}

/**
 * Whether the person has to choose between their version and someone else's. Trying the save
 * again then reopens that choice (the save meets the newer version again), so the header offers
 * it after the dialog was closed without choosing.
 */
export function saveFailureNeedsChoice(kind: SaveFailureKind | null | undefined): boolean {
    return kind === 'conflict' || kind === 'part_conflict';
}

/** What a flush of the autosave resolves to when it did not save. */
export interface FailedFlush {
    error?: string;
    kind?: SaveFailureKind;
}

/**
 * The sentence for a flush that did not save, for every caller that flushes before it acts
 * (close, publish, an AI turn, a restore, an overwrite). With a kind it is the plain sentence in
 * the person's language, never the hook's own English or the browser's error text.
 */
export function flushFailureText(res: FailedFlush, t: TranslateFn): string {
    if (res.kind) return saveFailureText(res.kind, t);
    return t('studio_editor.save.failed', 'Not saved. Your changes are kept in this tab.');
}

/** The sentence the header and the toasts show for a failed save. */
export function saveFailureText(kind: SaveFailureKind, t: TranslateFn): string {
    switch (kind) {
        case 'offline': return t('studio_editor.save.offline', 'Not saved: the server cannot be reached. Your changes are kept in this tab.');
        case 'server': return t('studio_editor.save.server', 'Not saved: something went wrong on the server. Your changes are kept in this tab.');
        case 'too_large': return t('studio_editor.save.too_large', 'Not saved: the app has grown too large. Remove a screen or some components, then it saves again.');
        case 'invalid': return t('studio_editor.save.invalid', 'Not saved: something in the app needs fixing first.');
        case 'conflict': return t('studio_editor.save.conflict', 'Not saved: someone else saved this app in the meantime. Choose which version to keep.');
        case 'part_conflict': return t('studio_editor.save.part_conflict', 'Someone else changed a part of this app. Choose per part which version to keep.');
        case 'managed': return t('studio_editor.save.managed', 'Not saved: a Solution stage manages this app, so it cannot be changed here.');
        case 'lost_access': return t('studio_builders.no_longer_builder', 'You no longer build this app.');
        default: return t('studio_editor.save.refused', 'Not saved: the server did not accept the change. Your changes are kept in this tab.');
    }
}
