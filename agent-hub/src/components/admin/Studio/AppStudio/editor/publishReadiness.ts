/**
 * Whether the publish dialog's one primary button can be pressed, and if not, the sentence that
 * says why, next to the button. Publishing is one flow: the dialog shows who can open the app,
 * what changes and what the check found, and the button stays off while the check still asks
 * something (an acknowledgement, a reason, a fix, or a second person), so nothing goes live past a
 * check nobody read. The server judges again on publish (appStudio/goLive/gate.mts); this only
 * keeps the button honest. Pure.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { GoLiveView } from '../tests/goLiveApi';
import { ORG, PRIVATE } from './publishAccessSummary';

export interface ReadinessInput {
    /** The audience chosen in the dialog, and the one the app has now. */
    audience: string;
    currentAudience: string;
    /** "Specific groups" with no group ticked. */
    groupsIncomplete: boolean;
    /** A first publication to chosen groups can use their own organisation. */
    organizationMissing?: boolean;
    /** A Solution stage manages the app: only its audience moves, there is no check. */
    managed: boolean;
    /** The check: a refused publication's view wins over the preview. */
    view: GoLiveView | null;
    /** The preview is still on its way. */
    loading: boolean;
    acks: ReadonlySet<string>;
    reasons: Readonly<Record<string, string>>;
    /** What the server refused the last Publish for (the list at the top of the dialog): the same draft is refused again. */
    refusedErrors?: number;
}

export interface Readiness {
    ready: boolean;
    /** Why the button is off, in a sentence; null when it is on. */
    reason: string | null;
    /** Under the `block` policy the lines wait for a second person ("Publish anyway…" asks one). */
    needsSecond: boolean;
}

const ON: Readiness = { ready: true, reason: null, needsSecond: false };
const off = (reason: string, needsSecond = false): Readiness => ({ ready: false, reason, needsSecond });

/** What the chosen audience itself asks, before any check: null when it asks nothing. */
function audienceReadiness(input: ReadinessInput, t: TranslateFn): Readiness | null {
    if (input.audience === PRIVATE) {
        return input.currentAudience === PRIVATE ? off(t('studio_golive.reason_already_private', 'The app is a private draft already.')) : ON;
    }
    if (input.groupsIncomplete) return off(t('studio_golive.reason_groups', 'Choose at least one group.'));
    if (input.audience === ORG && (input.organizationMissing || input.view?.hasPublishingOrganization === false)) {
        return off(t('studio_publish_audience.missing', 'Publishing to everyone requires an organization.'));
    }
    if (input.managed) return ON;
    return null;
}

export function publishReadiness(input: ReadinessInput, t: TranslateFn): Readiness {
    // A refused draft is refused again: Publish waits until another audience or a changed app is tried.
    if (input.audience !== PRIVATE && input.refusedErrors) {
        return off(t('studio_golive.reason_refused', 'Publishing was refused for what is listed at the top ({count}): fix it in the app first.', { count: input.refusedErrors }));
    }
    const byAudience = audienceReadiness(input, t);
    if (byAudience) return byAudience;
    const { view } = input;
    // A check that could not be read is no reason to stop: the server checks again on publish.
    if (!view) return input.loading ? off(t('studio_golive.reason_loading', 'The check is still being read.')) : ON;
    return checkReadiness(view, input, t);
}

/** What the check still asks. */
function checkReadiness(view: GoLiveView, input: ReadinessInput, t: TranslateFn): Readiness {
    const lines = view.lines ?? [];
    const fixes = lines.filter(l => l.need === 'fix');
    if (fixes.length && fixes.every(l => ['build_stale', 'build_missing', 'build_red'].includes(l.code))) {
        return off(t('studio_visual.review_update', 'Review the component update above before publishing.'));
    }
    if (fixes.length) return off(t('studio_golive.reason_fix', 'Fix what the check names first.'));
    if (view.policy?.policy === 'block' && (view.missingAcks ?? []).length) {
        return off(t('studio_golive.reason_second', 'A second person acknowledges the lines of the check first (still open: {count}): ask with “Publish anyway…”.', { count: view.missingAcks.length }), true);
    }
    const unacked = lines.filter((l) => l.need === 'ack' && !input.acks.has(l.key)).length;
    if (unacked) return off(t('studio_golive.reason_acks', 'Acknowledge the lines of the check first. Still open: {count}.', { count: unacked }));
    if (lines.some((l) => l.need === 'reason' && !(input.reasons[l.key] ?? '').trim())) {
        return off(t('studio_golive.reason_reasons', 'Say why each part that is gone was removed.'));
    }
    // A check that still runs does not stop Publish: publishing waits for it, then goes on by itself.
    return ON;
}
