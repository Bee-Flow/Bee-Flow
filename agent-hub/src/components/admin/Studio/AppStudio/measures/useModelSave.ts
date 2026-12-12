/**
 * A hand change of the data model from the Models tab: saved through measureApi.saveModelChange,
 * the Models tab and the picker read again afterwards (['studio-app-schema', appId]), and a
 * definition the save rewrote is adopted by the editor. A save that needs a line of the check
 * confirmed (a change of the calendar's zone) waits in `ack` until the person confirms it, and is
 * then sent again with that line.
 */
import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { enginePgRequired } from '../tables/engineGate';
import type { EnginePgRequired } from '../tables/engineGate';
import { useEditorChrome } from '../editor/EditorChromeContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { saveModelChange } from './measureApi';
import type { AckLine } from './measureApi';
import type { MeasureModel } from './measuresModel';

type Change = (model: MeasureModel) => MeasureModel;

/**
 * The sentence a refused save shows: one fixed sentence in the person's language. Never the
 * check's own points, which are English and name keys and paths; the form refuses what it can
 * before saving (measureEdit.draftProblems).
 */
function refusalText(t: TranslateFn): string {
    return t('studio_measures.save_refused', 'The data model did not accept this change, so nothing was saved. Let the assistant look at it with Edit.');
}

/**
 * The engine gate's sentence in the person's language: measures and the calendar need the app's
 * data on Postgres, and an app still on SQLite is told how to move it (or that the server cannot).
 */
function engineText(engine: EnginePgRequired, t: TranslateFn): string {
    return engine.moveOnSave
        ? t('studio_app_move.gate_move_hint', 'This needs the data of the app on the new database. Move the data first: save the data model to move it.')
        : t('studio_app_move.gate_server_hint', 'This needs the data of the app on the new database, and this server keeps app data in SQLite. Ask the administrator to switch the server to Postgres.');
}

/**
 * The sentence of numbers that could not be read before saving: the engine gate's, else one fixed
 * sentence. Never the read's own refusal, which is English and names keys.
 */
export function previewErrorText(err: unknown, t: TranslateFn): string {
    const engine = enginePgRequired(err);
    return engine ? engineText(engine, t) : t('studio_measures.preview_failed', 'The numbers could not be counted.');
}

/** The sentence of a save that threw: never the error's own text, which is English. */
function caughtText(err: unknown, t: TranslateFn): string {
    const engine = enginePgRequired(err);
    return engine ? engineText(engine, t) : t('studio_measures.save_failed', 'The change could not be saved.');
}

export default function useModelSave(appId: string | null) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const chrome = useEditorChrome();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [ack, setAck] = useState<{ lines: AckLine[]; change: Change } | null>(null);

    // A save that rewrote the definition (a renamed measure on a screen): the editor takes it over.
    const adopt = useCallback((out: { definition?: unknown; definitionVersion?: number }) => {
        if (out.definition && typeof out.definitionVersion === 'number') chrome?.adoptServerDefinition?.(out.definition as AppDefinition, out.definitionVersion);
    }, [chrome]);

    const send = useCallback(async (change: Change, acks: string[]): Promise<boolean> => {
        if (!appId) return false;
        setSaving(true);
        setError(null);
        try {
            await chrome?.flush?.();
            const out = await saveModelChange(appId, change, acks);
            if (out.ok) {
                adopt(out);
                await qc.invalidateQueries({ queryKey: ['studio-app-schema', appId] });
                setAck(null);
                return true;
            }
            if ('needsAck' in out) { setAck({ lines: out.needsAck, change }); return false; }
            setError('engine' in out && out.engine ? engineText(out.engine, t) : refusalText(t));
            return false;
        } catch (err) {
            setError(caughtText(err, t));
            return false;
        } finally {
            setSaving(false);
        }
    }, [appId, adopt, chrome, qc, t]);

    const save = useCallback((change: Change) => send(change, []), [send]);
    const confirmAck = useCallback(async () => (ack ? send(ack.change, ack.lines.map((l) => l.key)) : false), [ack, send]);
    const cancelAck = useCallback(() => setAck(null), []);
    const clearError = useCallback(() => setError(null), []);
    return { save, saving, error, clearError, ack: ack?.lines ?? null, confirmAck, cancelAck };
}
