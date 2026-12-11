/**
 * How the version history names an entry, says what kind it is and who made it, in the person's
 * language. The server reads each stored summary into a kind, a maker and a step
 * (server/stores/studioApp/versionKinds.mts); the row id never reaches the screen.
 *
 *   a publication        "Version 3"                       Publication · by you · 27 Nov, 15:19
 *   a builder phase      "Customer screens"                Checkpoint · by the AI builder · …
 *   the end of a turn    "Change by the AI builder"        Automatic save · by the AI builder · …
 *   a restore            "Restored from version 3"         Restore · by you · …
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { listDate } from '@/utils/displayDates';
import type { PublishedInfo } from '../../tests/PublishedVersion';

export type VersionKind = 'published' | 'checkpoint' | 'autosave' | 'restore';

/** One saved version, as listVersions returns it (legacy snake_case included); a publication says more. */
export interface VersionEntry extends PublishedInfo {
    id?: string | number;
    versionId?: string | number;
    version?: string | number;
    summary?: string;
    label?: string;
    createdAt?: string;
    created_at?: string;
    kind?: VersionKind;
    madeBy?: 'person' | 'builder';
    step?: string;
    note?: string;
    restoredFromId?: string;
}

export const versionIdOf = (entry: VersionEntry) => entry.id ?? entry.versionId ?? entry.version;

/** The kind, also for a row from a server that does not say it yet. */
export function versionKindOf(entry: VersionEntry): VersionKind {
    if (entry.kind) return entry.kind;
    return entry.lane === 'published' || entry.summary === 'Published' ? 'published' : 'checkpoint';
}

/** The number people know a publication by, when the listing gave one. */
function publishedNumber(entry: VersionEntry): number | string | null {
    const n = entry.publishedVersion ?? entry.version;
    return typeof n === 'number' || (typeof n === 'string' && /^\d+$/.test(n)) ? n : null;
}

/** "version 3", or "the version of 27 Nov, 15:19": how another entry is named inside a sentence. */
function referenceTo(source: VersionEntry | undefined, t: TranslateFn, locale: string): string {
    if (!source) return t('studio_editor.versions.ref_earlier', 'an earlier version');
    const n = versionKindOf(source) === 'published' ? publishedNumber(source) : null;
    if (n != null) return t('studio_editor.versions.ref_number', 'version {n}', { n });
    const at = listDate(source.createdAt || source.created_at, locale);
    return at ? t('studio_editor.versions.ref_date', 'the version of {date}', { date: at }) : t('studio_editor.versions.ref_earlier', 'an earlier version');
}

/** The entry's name: its number, the summary the person or the builder gave, or what happened. */
export function versionTitle(entry: VersionEntry, all: readonly VersionEntry[], t: TranslateFn, locale: string): string {
    if (entry.label) return entry.label;
    const kind = versionKindOf(entry);
    if (kind === 'published') {
        const n = publishedNumber(entry);
        return n != null ? t('studio_editor.versions.title_number', 'Version {n}', { n }) : t('studio_editor.versions.title_published', 'Publication');
    }
    const source = entry.restoredFromId ? all.find((other) => String(versionIdOf(other)) === entry.restoredFromId) : undefined;
    switch (entry.step) {
        case 'restored': return t('studio_editor.versions.title_restored', 'Restored from {source}', { source: referenceTo(source, t, locale) });
        case 'before_restore': return t('studio_editor.versions.title_before_restore', 'Your draft before restoring {source}', { source: referenceTo(source, t, locale) });
        case 'before_plan': return t('studio_editor.versions.title_before_plan', 'Before the AI builder started the plan');
        case 'finished': return t('studio_editor.versions.title_finished', 'The AI builder finished the build');
        case 'change': return t('studio_editor.versions.title_change', 'Change by the AI builder');
        case 'phase':
        case 'note': return entry.note || t('studio_editor.versions.title_saved', 'Saved version');
        default: {
            // A row that carries a number of its own is known by it.
            const n = publishedNumber(entry);
            return n != null ? t('studio_editor.versions.title_number', 'Version {n}', { n }) : t('studio_editor.versions.title_saved', 'Saved version');
        }
    }
}

/** The kind as one word: Publication, Checkpoint, Automatic save, Restore. */
export function versionKindLabel(kind: VersionKind, t: TranslateFn): string {
    switch (kind) {
        case 'published': return t('studio_editor.versions.kind_published', 'Publication');
        case 'autosave': return t('studio_editor.versions.kind_autosave', 'Automatic save');
        case 'restore': return t('studio_editor.versions.kind_restore', 'Restore');
        default: return t('studio_editor.versions.kind_checkpoint', 'Checkpoint');
    }
}

/** "by you · 27 Nov, 15:19" or "by the AI builder · …". Only the owner sees the history, so a person's entry is theirs. */
export function versionByline(entry: VersionEntry, t: TranslateFn, locale: string): string {
    const who = entry.madeBy === 'builder'
        ? t('studio_editor.versions.by_builder', 'by the AI builder')
        : t('studio_editor.versions.by_you', 'by you');
    const at = listDate(entry.createdAt || entry.created_at, locale);
    return at ? `${who} · ${at}` : who;
}
