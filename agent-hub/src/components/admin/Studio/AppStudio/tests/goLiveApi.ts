// The check before publication of an app (server: routes/studioApps/goLive.mts and
// appStudio/goLive/gate.mts): the verdict of the draft, the full round, the app's policy and a
// request for a second person. The api object is injectable (tests).

import type { TableCheck } from './testsApi';
import { useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import type { Msg } from './sayMsg';

export type GoLivePolicy = 'off' | 'warn' | 'block';
type GoLiveOutcome = 'pass' | 'baseline' | 'needs_ack' | 'needs_second_person' | 'needs_reason' | 'blocked' | 'wait';
type GoLiveNeed = 'ack' | 'reason' | 'fix' | 'wait' | 'info';

/** One line of the check: what it found and what it needs. */
export interface GoLiveLine {
    key: string;
    code: string;
    need: GoLiveNeed;
    /** The English sentence; `msg` says it in the person's language. */
    text: string;
    msg?: Msg;
    role?: string | null;
    subject?: string;
}

export interface GoLiveChange { area: string; id: string; change: string; text: string; msg?: Msg; from?: string; to?: string }
interface GoLiveTypeChange {
    table: string; field: string; from: string; to: string; screens: string[]; formulas: Array<{ expr: string; screenId: string | null }>;
    /** Which screens read the field, by their names; absent when none does. */
    text?: string; msg?: Msg;
}
interface GoLiveTest { id: string; name: string; kind?: string; revision?: number; status?: string; part?: 'changed' | 'unchanged' }

/** What the Check tab shows, and what a refused publication carries as `goLive`. */
export interface GoLiveView {
    outcome: GoLiveOutcome;
    /** Owner only. First publication to chosen groups can use their organisation instead. */
    hasPublishingOrganization?: boolean;
    sentence: string;
    sentenceMsg?: Msg;
    /** Nothing of the app was live before: the check asks one summary acknowledgement. */
    firstPublication?: boolean;
    policy: { policy: GoLivePolicy; source: 'default' | 'organisation' | 'app'; defaultPolicy: GoLivePolicy; orgMinimum: GoLivePolicy | null; appPolicy: GoLivePolicy | null };
    exempt: boolean;
    lines: GoLiveLine[];
    missingAcks: string[];
    missingReasons: Array<{ kind: string; name: string }>;
    fingerprint: string;
    /** `sections`: what other parts add to "What changes" (the code's files and schemas), by section name. */
    impact: { changes: GoLiveChange[]; typeChanges: GoLiveTypeChange[]; sections?: Record<string, GoLiveChange[]> };
    /** `at`: when the round's report was made; `passed` of `total` tests passed in it. */
    round: { verdict: string; reportId: string | null; jobId: string | null; tests: GoLiveTest[]; at?: string | null; passed?: number; total?: number } | null;
    tests: GoLiveTest[];
    /** How the last refresh of each model table with checks ended: its own line, never part of the outcome. */
    checks?: TableCheck[];
}

/** What the owner sends with a publication or a data model save. */
export interface GoLiveAnswers {
    goLiveAcks: string[];
    removedNameReasons: Array<{ kind: string; name: string; reason: string }>;
}

export interface PublicationCheck {
    sharedGroups: string[];
    fingerprint: string;
}

export interface GoLiveApi {
    preview(appId: string, sharedGroups?: string[]): Promise<GoLiveView>;
    run(appId: string, sharedGroups?: string[]): Promise<{ started: boolean; jobId: string | null }>;
    setPolicy(appId: string, policy: GoLivePolicy | null): Promise<{ ok: boolean; policy: GoLivePolicy | null; lowered?: boolean }>;
    /**
     * With `model`: the keys are lines of that data model save, not of the next publication; with
     * `versionId`: lines of making that older publication live again.
     */
    askSecondPerson(appId: string, keys: string[], model?: Record<string, unknown>, versionId?: string, publication?: PublicationCheck): Promise<{ ok: boolean }>;
}

// server/appStudio/goLive/secondPerson.mts shows every line of one approval.
const APPROVAL_LINES = 200;

export const goLiveApi: GoLiveApi = {
    preview: (appId, sharedGroups) => apiJson('GET /api/studio-apps/{id}/golive', {
        params: { id: appId }, query: { sharedGroups: JSON.stringify(sharedGroups) },
    }),
    run: (appId, sharedGroups) => apiJson('POST /api/studio-apps/{id}/golive/run', { params: { id: appId }, body: { sharedGroups } }),
    setPolicy: (appId, policy) => apiJson('PUT /api/studio-apps/{id}/golive/policy', { params: { id: appId }, body: { policy } }),
    askSecondPerson: async (appId, keys, model, versionId, publication) => {
        const subject = { ...(model ? { model } : {}), ...(versionId ? { versionId } : {}), ...publication };
        for (let i = 0; i < keys.length; i += APPROVAL_LINES) {
            await apiJson('POST /api/studio-apps/{id}/golive/approval', {
                params: { id: appId }, body: { keys: keys.slice(i, i + APPROVAL_LINES), ...subject },
            });
        }
        return { ok: keys.length > 0 };
    },
};

/** The publication that waits for its check, or how it ended (server: appStudio/goLive/waitingPublication.mts). */
export interface WaitingPublication {
    state: 'waiting' | 'published' | 'refused';
    since: string;
    endedAt: string | null;
    /** The sentence: it runs, it went live, or why not. `text` is its English. */
    msg: Msg;
    text: string;
    publishedVersion?: number | null;
}

/** How far the newest check of the app is (server: appStudio/goLive/report.mts roundProgress). */
export interface RoundProgress { running: boolean; done: number; total: number; startedAt: string | null }

export interface WaitingApi {
    waiting(appId: string): Promise<{ waiting: WaitingPublication | null; round: RoundProgress | null }>;
}

export const waitingApi: WaitingApi = {
    waiting: (appId) => apiJson('GET /api/studio-apps/{id}/golive/waiting', { params: { id: appId } }),
};

// Without a choice this remains the prefix for invalidating every audience of the app.
export const goLivePreviewKey = (appId: string, sharedGroups?: string[]) =>
    ['studio-app-golive', appId, ...(sharedGroups ? [[...sharedGroups].sort()] : [])] as const;

/** The check of the draft as it stands (the publish dialog and its check read the same query). */
export function useGoLivePreview(api: Pick<GoLiveApi, 'preview'>, appId: string, enabled = true, sharedGroups?: string[]) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: goLivePreviewKey(appId, sharedGroups),
        queryFn: () => sharedGroups ? api.preview(appId, sharedGroups) : api.preview(appId),
        enabled: enabled && attached && !!appId, retry: false, staleTime: 5_000,
    }, client);
}

/**
 * How far the running check is, and whether a publication waits for it, read every few seconds
 * while `active`. Nothing is kept once nobody reads it (`gcTime` 0): an answer of an earlier round
 * must never stand for this one.
 */
export function useRoundProgress(api: WaitingApi, appId: string, active: boolean) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: ['studio-app-golive-round', appId],
        queryFn: () => api.waiting(appId),
        enabled: active && attached && !!appId,
        refetchInterval: active ? 2_500 : false,
        retry: false,
        gcTime: 0,
    }, client);
}

/** The answer of making an older publication the live version again (server: goLive/rollback.mts). */
export interface RepublishAnswer {
    ok: boolean;
    publishedVersion: number | null;
    snapshotId: string;
    report: { verdict: string | null; label: string | null };
    smoke: { tests: number };
}

export interface RepublishApi {
    /**
     * Refused (409) with a sentence that names the fields the version reads and the model no longer
     * has, or (with `goLive`) with the lines of the access check when the version gives more people
     * access than the live one: made live again with those lines acknowledged (`acks`).
     */
    republish(appId: string, versionId: string, acks?: string[]): Promise<RepublishAnswer>;
}

export const republishApi: RepublishApi = {
    republish: (appId, versionId, acks) => apiJson('POST /api/studio-apps/{id}/versions/{versionId}/republish', {
        params: { id: appId, versionId }, ...(acks?.length ? { body: { goLiveAcks: acks } } : {}),
    }),
};

/** The `name_removed:<kind>:<name>` key of a line, as the kind and name it is about. */
function removedNameOf(key: string): { kind: string; name: string } | null {
    if (!key.startsWith('name_removed:')) return null;
    const rest = key.slice('name_removed:'.length);
    const at = rest.indexOf(':');
    return at > 0 ? { kind: rest.slice(0, at), name: rest.slice(at + 1) } : null;
}

/** The answers as the server takes them: acknowledged keys, and a reason per dropped name that has one. */
export function answersOf(acks: Set<string>, reasons: Record<string, string>): GoLiveAnswers {
    const removedNameReasons: GoLiveAnswers['removedNameReasons'] = [];
    for (const [key, reason] of Object.entries(reasons)) {
        const name = removedNameOf(key);
        if (name && reason.trim()) removedNameReasons.push({ ...name, reason: reason.trim() });
    }
    return { goLiveAcks: [...acks], removedNameReasons };
}
