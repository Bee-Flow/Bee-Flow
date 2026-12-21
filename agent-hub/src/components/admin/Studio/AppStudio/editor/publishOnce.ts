/**
 * One press of Publish in the publish dialog, as an outcome the dialog acts on: the draft is saved
 * first (a failed save publishes nothing and says why in the editor's own sentence), then the
 * server publishes, waits for its check (202), or refuses (the check's view, a 422 list, the app's
 * code that must be built again, or anything else). Kept apart from the dialog so the dialog stays
 * a payload and an answer.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, errorStatus, messageOf } from '@/utils/caughtError';
import { studioAppsApi } from '../studioAppsApi';
import { codeRefusalKey } from '../code/CodePublishRefusal';
import type { CodeRefusalKey } from '../code/CodePublishRefusal';
import { asIssueList } from './PublishModal.helpers';
import type { Findings, PublishModalProps, PublishPayload } from './PublishModal.types';
import { flushFailureText } from './saveFailure';
import type { FailedFlush } from './saveFailure';
import { goLiveRefusalOf, isGoLivePending } from './useGoLiveAnswers';
import type { GoLiveAnswers, GoLiveView } from '../tests/goLiveApi';
import { sayMsg } from '../tests/sayMsg';
import type { Msg } from '../tests/sayMsg';

export type PublishOutcome =
    | { kind: 'not_saved'; text: string }
    | { kind: 'pending' }
    | { kind: 'done'; res: { isPublished?: boolean; sharedGroups?: string[]; publishedVersion?: number | null } | null }
    | { kind: 'check'; view: GoLiveView }
    | { kind: 'blockers'; findings: Findings }
    /** Refused for the app's code (a build that is missing, red or stale): the dialog offers to build it and publish again. */
    | { kind: 'code'; refusal: CodeRefusalKey }
    | { kind: 'organization_missing' }
    | { kind: 'failed'; text: string };

/**
 * An edit made in the dialog (the public page tab) can still be in the autosave queue, and
 * publishing freezes what the server has: save first. A failed save is said the way the editor
 * says it everywhere (./saveFailure.ts), never the save's own error text.
 */
export async function notSaved(onFlush: PublishModalProps['onFlush'], t: TranslateFn): Promise<string | null> {
    const flushed = await onFlush?.();
    if (flushed && flushed.ok === false) return flushFailureText(flushed as FailedFlush, t);
    return null;
}

/** The check's sentence of a code build refusal that carries only its code (server: appStudio/code/publishGate.mts). */
const BUILD_REFUSAL: Readonly<Record<string, [string, string]>> = Object.freeze({
    'code.build_stale': ['studio_golive.build_stale', "The build of the app's code is older than its code: build it again before publishing."],
    'code.build_failed': ['studio_golive.build_red', "The build of the app's code failed: fix it before publishing."],
    'code.not_built': ['studio_golive.build_missing', "The app's code has not been built yet: build it before publishing."],
});

const isMsg = (v: unknown): v is Msg => !!v && typeof v === 'object' && typeof (v as { key?: unknown })['key'] === 'string';

/**
 * A refusal in the person's language: the sentences it carries as keys (`msgs`), else the check's
 * sentence of a code build refusal, else null (the caller says the server's text or a plain failure).
 */
function refusalSentence(body: Record<string, unknown> | null | undefined, t: TranslateFn): string | null {
    const msgs = Array.isArray(body?.msgs) ? body.msgs.filter(isMsg) : [];
    const said = msgs.map((m) => sayMsg(t, m)).filter(Boolean).join(' ');
    if (said) return said;
    const code = typeof body?.code === 'string' ? body.code : '';
    const build = Object.hasOwn(BUILD_REFUSAL, code) ? BUILD_REFUSAL[code] : null;
    return build ? t(build[0], build[1]) : null;
}

/** A membership can change after the preview, and older servers omit the hint. The existing
 * PATCH refusal has no code, so recognise its exact message only for this one audience. */
function organizationRefused(err: unknown, payload: PublishPayload) {
    if (!payload.isPublished || payload.sharedGroups?.length || errorStatus(err) !== 400) return false;
    return (errorBodyRecord(err)?.error ?? messageOf(err, '')) === 'Cannot publish: owner has no organisation';
}

export async function publishOnce(
    { appId, payload, onFlush }: { appId: string; payload: PublishPayload & Partial<GoLiveAnswers>; onFlush: PublishModalProps['onFlush'] },
    t: TranslateFn,
): Promise<PublishOutcome> {
    const unsaved = await notSaved(onFlush, t);
    if (unsaved) return { kind: 'not_saved', text: unsaved };
    try {
        const res = await studioAppsApi.publish(appId, payload);
        return isGoLivePending(res) ? { kind: 'pending' } : { kind: 'done', res };
    } catch (err) {
        if (organizationRefused(err, payload)) return { kind: 'organization_missing' };
        // The check refused it: its lines are answered in the dialog.
        const view = goLiveRefusalOf(err);
        if (view) return { kind: 'check', view };
        // 422 = the server listed exactly what is wrong: the dialog shows that list.
        const errors = errorStatus(err) === 422 ? asIssueList(errorBodyRecord(err)?.errors) : [];
        if (errors.length) return { kind: 'blockers', findings: { errors, warnings: asIssueList(errorBodyRecord(err)?.warnings) } };
        // The code is not built for this draft: said with the button that builds it and publishes again.
        const code = codeRefusalKey(err);
        if (code) return { kind: 'code', refusal: code };
        return { kind: 'failed', text: refusalSentence(errorBodyRecord(err), t) ?? messageOf(err, t('app_studio.publish.failed', 'Publishing failed.')) };
    }
}
