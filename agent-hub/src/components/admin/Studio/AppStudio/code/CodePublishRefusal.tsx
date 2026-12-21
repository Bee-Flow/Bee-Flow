import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, errorCode, errorStatus } from '@/utils/caughtError';
import { useMayDo } from '../collab/buildRights';
import { useRunCodeBuild } from './useCodeBuildState';
import { updateIssue, useVisualDefinition } from '../editor/componentUpdates';
import { useEditorChrome } from '../editor/EditorChromeContext';

/**
 * A publication the server refused because of the app's code (appStudio/code/publishGate.mts: a
 * 409 whose `code` starts with `code.` and whose `msgs` carry the sentence as a key), said in the
 * person's language, with the button that builds the code and publishes again (the dialog then
 * saves the draft, reads the check again and publishes when it asks nothing more). The publish
 * dialog (editor/PublishModal.tsx) shows it in place of a failure: for a refusal of Publish
 * (`codeRefusalKey(err)`, through editor/publishOnce.ts), for a publication that waited for its
 * check and was then refused for the code (`codeRefusalKeyOfEnd(end)`), and for the check's own
 * line about the build (`codeRefusalKeyOfCheck(view)`), which keeps Publish off before anyone tries.
 * The button only where a build can help: not for an app a Solution stage manages (the server
 * judges its deployed release), not for a private draft, not for someone who may not build code.
 */

const KEYS = ['studio_code.publish_not_built', 'studio_code.publish_build_failed', 'studio_code.publish_build_stale'] as const;
type RefusalKey = typeof KEYS[number];
export type CodeRefusalKey = RefusalKey;

/** The key of a refusal for the app's code, or null for any other failure. */
export function codeRefusalKey(err: unknown): RefusalKey | null {
    const body = errorBodyRecord(err);
    const code = typeof body?.code === 'string' ? body.code : errorCode(err);
    if (errorStatus(err) !== 409 || !code?.startsWith('code.')) return null;
    const msgs = body?.msgs;
    const sent = Array.isArray(msgs) && msgs[0] && typeof msgs[0] === 'object' ? (msgs[0] as { key?: unknown }).key : null;
    // The sentence the refusal sends, else the one its code stands for.
    for (const key of [sent, `studio_code.publish_${code.slice('code.'.length)}`]) {
        if (typeof key === 'string' && (KEYS as readonly string[]).includes(key)) return key as RefusalKey;
    }
    return null;
}

/** The check's own sentences of a code build (server: appStudio/goLive), as the refusal they stand for. */
const CHECK_KEYS: Readonly<Record<string, RefusalKey>> = Object.freeze({
    'studio_golive.build_missing': 'studio_code.publish_not_built',
    'studio_golive.build_red': 'studio_code.publish_build_failed',
    'studio_golive.build_stale': 'studio_code.publish_build_stale',
});

interface KeyedMsg { key?: unknown; values?: Record<string, unknown> }
const keyOf = (m: unknown): string | null => (m && typeof m === 'object' && typeof (m as KeyedMsg).key === 'string' ? (m as { key: string }).key : null);

/**
 * The same refusal as the end of a publication that waited for its check (server:
 * appStudio/goLive/waitingPublication.mts endOfResume): a refused end whose sentence carries the
 * refusal's own key as `reason`, or the check's sentence of the code build. Null for any other end.
 */
export function codeRefusalKeyOfEnd(end: { state?: string; msg?: KeyedMsg | null } | null | undefined): RefusalKey | null {
    if (end?.state !== 'refused') return null;
    const reason = keyOf(end.msg?.values?.reason);
    if (!reason) return null;
    if ((KEYS as readonly string[]).includes(reason)) return reason as RefusalKey;
    return Object.hasOwn(CHECK_KEYS, reason) ? CHECK_KEYS[reason] : null;
}

/** The refusal the check's line about the build stands for (server: appStudio/goLive/judge.mts buildLines), or null. */
export function codeRefusalKeyOfCheck(view: { lines?: Array<{ code?: string; need?: string }> } | null | undefined): RefusalKey | null {
    const line = (view?.lines ?? []).find((l) => l.need === 'fix' && Object.hasOwn(CHECK_KEYS, `studio_golive.${l.code}`));
    return line ? CHECK_KEYS[`studio_golive.${line.code}`] : null;
}

function sentence(t: TranslateFn, key: RefusalKey): string {
    if (key === 'studio_code.publish_build_failed') return t('studio_code.publish_build_failed', 'The code of this app does not build. Fix the errors the build shows, then publish.');
    if (key === 'studio_code.publish_build_stale') return t('studio_code.publish_build_stale', 'The code was built for an older version of its components or data model. Build it again, then publish.');
    return t('studio_code.publish_not_built', 'The code of this app has not been built yet. Build it, then publish.');
}

interface Props {
    appId: string;
    messageKey: RefusalKey;
    /** Whether building the draft's code can lift the refusal (false: the sentence only). */
    canBuild?: boolean;
    /** After a green build, with its pin in the draft as drawn: save, read the check again, publish. */
    onPublishAgain: () => Promise<unknown> | unknown;
}

export default function CodePublishRefusal({ appId, messageKey, canBuild = true, onPublishAgain }: Props) {
    const { t } = useTranslation();
    const mayBuild = useMayDo('code_write');
    const visual = !!useVisualDefinition();
    const chrome = useEditorChrome();
    const runBuild = useRunCodeBuild(appId, undefined, visual);
    const failed = t('studio_component_ui.update_failed', 'Could not update the components.');
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const again = async () => {
        setProblem(null);
        setBusy(true);
        try {
            if (visual && (await chrome?.flush?.())?.ok === false) {
                setProblem(t('studio_component_ui.save_first', 'Save the latest changes before updating.'));
                return;
            }
            const out = await runBuild();
            if (out.status !== 'ok') {
                setProblem(visual ? failed : t('studio_code.rebuild_failed', 'The code was built again but has problems. Open the code to see them.'));
                return;
            }
            // The build put its pin in the draft; the save reads the draft as last drawn, so let it draw first.
            await new Promise((resolve) => { setTimeout(resolve, 0); });
            await onPublishAgain();
        } catch (err) {
            setProblem(visual ? failed : err instanceof Error ? err.message : String(err));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="flex flex-col gap-2 rounded-md border border-[var(--border-default)] p-3" role="alert" data-code-publish-refusal={messageKey}>
            <p className="text-sm text-[var(--text-primary)]">{visual ? updateIssue(messageKey, t) : sentence(t, messageKey)}</p>
            {canBuild && mayBuild ? (
                <button
                    type="button"
                    className="inline-flex w-fit items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60"
                    disabled={busy}
                    onClick={() => { void again(); }}
                >
                    <RefreshCw className={`h-3.5 w-3.5${busy ? ' animate-spin' : ''}`} aria-hidden="true" />
                    {visual
                        ? busy ? t('studio_component_ui.updating', 'Updating…') : t('studio_component_ui.publish', 'Update components and publish')
                        : busy ? t('studio_code.building', 'Building…') : t('studio_code.publish_rebuild', 'Build the code and publish again')}
                </button>
            ) : null}
            {problem ? <p className="text-xs text-[var(--error-ink)]">{problem}</p> : null}
        </div>
    );
}
