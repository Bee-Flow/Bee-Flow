// @typecheck strict
/**
 * What kind of entry a row of the version history is, read from the summary the writer stored
 * (stores/studioApp/versions.js is the one writer). The summary column holds a fixed English
 * word per writer, so the history listed it as it was ("AI change", "Checkpoint") and named
 * an entry by its id. This reads it into data the editor turns into a sentence in the
 * person's language (agent-hub .../editor/header/versionEntry.ts): the kind (a publication,
 * a checkpoint, an automatic save, a restore), who made it (the person or the AI builder),
 * the builder's step, the phase name the builder gave, and the version a restore came from.
 */

/** The summary of the snapshot a publication writes. */
export const PUBLISHED_SUMMARY = 'Published';
/** The default summary of a checkpoint. */
export const CHECKPOINT_SUMMARY = 'Checkpoint';
/** The AI builder's rows (routes/ai/appStudioBuilder/chatStream.js, usecases/ai/appStudioBuilder/). */
export const BUILDER_CHECKPOINT_PREFIX = 'AI checkpoint — ';
export const BUILDER_BEFORE_PLAN = 'AI checkpoint — before plan';
export const BUILDER_FINISHED = 'AI build finished';
export const BUILDER_CHANGE = 'AI change';

/** The summary of the checkpoint the AI builder writes when it starts a phase of its plan. */
export function builderPhaseSummary(label: unknown): string {
    return `${BUILDER_CHECKPOINT_PREFIX}${typeof label === 'string' ? label : ''}`;
}
/** A restore writes two rows: the draft as it was (`Before restoring <id>`) and the result (`Restored from <id>`). */
export const BEFORE_RESTORE_PREFIX = 'Before restoring ';
export const RESTORED_PREFIX = 'Restored from ';

export type VersionKind = 'published' | 'checkpoint' | 'autosave' | 'restore';
export type VersionStep = 'published' | 'saved' | 'note' | 'before_plan' | 'phase' | 'finished' | 'change' | 'before_restore' | 'restored';

export interface VersionKindInfo {
    kind: VersionKind;
    madeBy: 'person' | 'builder';
    step: VersionStep;
    /** The builder's phase name, or the summary a person gave a checkpoint. */
    note?: string;
    /** The version a restore brought back (or was about to). */
    restoredFromId?: string;
}

/** The kind of one history row. A publication is known by its lane as well as its summary. */
export function classifyVersionSummary(summary: unknown, lane: unknown): VersionKindInfo {
    const text = typeof summary === 'string' ? summary.trim() : '';
    if (lane === 'published' || text === PUBLISHED_SUMMARY) return { kind: 'published', madeBy: 'person', step: 'published' };
    if (text === BUILDER_BEFORE_PLAN) return { kind: 'checkpoint', madeBy: 'builder', step: 'before_plan' };
    // Against the prefix without its last space: the summary is trimmed, so a phase without a name ends in the dash.
    const builderPrefix = BUILDER_CHECKPOINT_PREFIX.trimEnd();
    if (text.startsWith(builderPrefix)) {
        const note = text.slice(builderPrefix.length).trim();
        return note ? { kind: 'checkpoint', madeBy: 'builder', step: 'phase', note } : { kind: 'checkpoint', madeBy: 'builder', step: 'change' };
    }
    if (text === BUILDER_FINISHED) return { kind: 'autosave', madeBy: 'builder', step: 'finished' };
    if (text === BUILDER_CHANGE) return { kind: 'autosave', madeBy: 'builder', step: 'change' };
    if (text.startsWith(BEFORE_RESTORE_PREFIX)) {
        return { kind: 'autosave', madeBy: 'person', step: 'before_restore', restoredFromId: text.slice(BEFORE_RESTORE_PREFIX.length).trim() };
    }
    if (text.startsWith(RESTORED_PREFIX)) {
        return { kind: 'restore', madeBy: 'person', step: 'restored', restoredFromId: text.slice(RESTORED_PREFIX.length).trim() };
    }
    if (!text || text === CHECKPOINT_SUMMARY) return { kind: 'checkpoint', madeBy: 'person', step: 'saved' };
    return { kind: 'checkpoint', madeBy: 'person', step: 'note', note: text };
}
