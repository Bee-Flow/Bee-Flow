/**
 * The pieces of one Publish in the dialog (PublishModal.tsx): what the check says about the choice
 * the person made, an attempt with the dialog busy, the check read afresh after a build, and
 * whether a refusal is about the app's code.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { TranslateFn } from '@/hooks/useTranslation';
import { GROUPS, ORG } from './publishAccessSummary';
import { publishReadiness } from './publishReadiness';
import type { PublishModalProps } from './PublishModal.types';
import { goLiveApi, goLivePreviewKey } from '../tests/goLiveApi';
import type { GoLiveView } from '../tests/goLiveApi';
import { codeRefusalKeyOfCheck, codeRefusalKeyOfEnd } from '../code/CodePublishRefusal';
import type { CodeRefusalKey } from '../code/CodePublishRefusal';

/** Refused for the code: by this Publish, at the end of a publication that waited for its check, or named by the check. */
export function codeRefusalOf(refused: CodeRefusalKey | null, pending: PublishModalProps['pending'], view: GoLiveView | null) {
    const endedForCode = pending && !pending.following ? codeRefusalKeyOfEnd(pending.status) : null;
    return { endedForCode, codeRefused: refused ?? endedForCode ?? codeRefusalKeyOfCheck(view) };
}

/** What the dialog keeps of the person's choice and of an attempt. */
export interface AttemptState {
    audience: string;
    selectedGroups: Set<string>;
    organizationRefused?: boolean;
    setBusy: (busy: boolean) => void;
    setBlockers: (none: null) => void;
    setNotSaved: (none: null) => void;
    setCodeRefusal: (none: null) => void;
    /** The last Publish's refusal (the server's list of what to fix), if any. */
    blockers?: { errors: unknown[] } | null;
}

export interface ReadinessSources {
    d: AttemptState;
    goLive: { refused: GoLiveView | null; acks: Set<string>; reasons: Record<string, string> };
    preview: { data?: GoLiveView; isLoading: boolean };
    checked: boolean;
    managed: boolean;
    currentAudience: string;
}

/** The check the dialog reads (a refusal's view wins over the preview), and whether Publish can be pressed with it or with a fresher one. */
export function readinessIn({ d, goLive, preview, checked, managed, currentAudience }: ReadinessSources, t: TranslateFn) {
    const groupsIncomplete = d.audience === GROUPS && d.selectedGroups.size === 0;
    const view = checked ? (goLive.refused ?? preview.data ?? null) : null;
    const organizationMissing = (of: GoLiveView | null) =>
        d.organizationRefused === true || (of?.hasPublishingOrganization ?? preview.data?.hasPublishingOrganization) === false;
    const readinessOf = (of: GoLiveView | null, loading: boolean) => publishReadiness({
        audience: d.audience, currentAudience, groupsIncomplete, managed, view: of, loading,
        acks: of?.fingerprint === view?.fingerprint ? goLive.acks : new Set(),
        reasons: of?.fingerprint === view?.fingerprint ? goLive.reasons : {},
        organizationMissing: organizationMissing(of),
        refusedErrors: d.blockers?.errors.length ?? 0,
    }, t);
    const unavailable = organizationMissing(view);
    const audienceBlocked = groupsIncomplete || (unavailable && d.audience === ORG);
    return { groupsIncomplete, organizationMissing: unavailable, audienceBlocked, view, readinessOf, readiness: readinessOf(view, checked && preview.isLoading) };
}

/** One attempt with the dialog busy and the previous refusals cleared. */
export async function attemptIn(d: AttemptState, work: () => Promise<void>): Promise<void> {
    d.setBusy(true);
    d.setBlockers(null);
    d.setNotSaved(null);
    d.setCodeRefusal(null);
    try {
        await work();
    } finally {
        d.setBusy(false);
    }
}

/** The check read afresh after a build; null when it cannot be read (the server judges again on publish). */
export async function freshCheck(client: QueryClient, appId: string, sharedGroups?: string[]): Promise<GoLiveView | null> {
    try {
        return await client.fetchQuery({ queryKey: goLivePreviewKey(appId, sharedGroups), queryFn: () => goLiveApi.preview(appId, sharedGroups), staleTime: 0 });
    } catch {
        return null;
    }
}
