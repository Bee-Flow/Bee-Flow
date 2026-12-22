import { errorBody, RefusedError } from '@/api/mutate';
import { refreshShieldAccess } from '@/api/queries/orgShieldPolicy';
import { type ApiBody, apiRequest } from '@/api/typedRequest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { describeSaveResult } from './orgShieldClamps';
import type { ShieldDoc as Doc } from './orgShieldDoc';

/** The save bar's line; `tabs` names the panes a warning concerns. */
export interface ShieldMessage {
    type: 'success' | 'warning' | 'error';
    text: string;
    tabs?: string[];
}

/** What a save resolves to, for the caller that wants to react to it. */
export interface ShieldSaveResult {
    ok: boolean;
    error?: string;
    clamped?: string[];
    termErrors?: unknown[];
    typeErrors?: unknown[];
    partialFailures?: string[];
    conflict?: boolean;
}

export async function writeShieldPolicy(orgId: string, payload: Doc) {
    const response = await apiRequest('PUT /api/org-privacy-shield/{orgId}', {
        params: { orgId },
        body: payload as ApiBody<'PUT /api/org-privacy-shield/{orgId}'>,
    });
    const data = await response.json();
    refreshShieldAccess(orgId);
    return data;
}

function savedPolicy(value: unknown): Doc | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value as Doc;
}

export function describeShieldSave(
    data: NonNullable<Parameters<typeof describeSaveResult>[0]>,
    { previous, payload, discardDraft }: { previous: Doc; payload: Doc; discardDraft: boolean },
    t: TranslateFn,
) {
    const versioned = typeof previous.revision === 'string';
    const policy = savedPolicy(data.config) ?? (versioned ? null : { ...previous, ...payload });
    if (!policy) return null;
    const { message, result } = describeSaveResult(data, t);
    const savedDraft = message.type === 'success' && versioned && !payload.enabled && !discardDraft;
    const notice = savedDraft
        ? { type: 'success' as const, text: t('privacy_compliance.draft_saved', 'Draft saved. Privacy Shield is still off.') }
        : message as ShieldMessage;
    return { policy, message: notice, result };
}

export function describeSaveFailure(error: unknown, t: TranslateFn): {
    result: ShieldSaveResult;
    accessError?: { status: number };
    message?: ShieldMessage;
} {
    const refused = error instanceof RefusedError ? error : null;
    if (refused?.status === 409) return { result: { ok: false, conflict: true } };
    const accessError = refused && [403, 404].includes(refused.status) ? { status: refused.status } : undefined;
    const body = refused ? errorBody(refused) : null;
    const failure = safeguardError(body, t) || body?.error || t('shield_management.save_failed', 'Could not save settings. Try again.');
    return { result: { ok: false, error: failure }, accessError, message: { type: 'error', text: failure } };
}

function safeguardError(body: ReturnType<typeof errorBody>, t: TranslateFn) {
    if (body?.code !== 'invalid_request' || !Array.isArray(body.details)) return null;
    if (hasSafeguardError(body.details, 'body.dlpAllowlistedHosts')) {
        return t('privacy_compliance.trusted_invalid', 'Use a full hostname with an optional port. URLs, wildcards and public suffixes are not allowed.');
    }
    if (hasSafeguardError(body.details, 'body.collectionIds')) {
        return t('shield_safeguards.collection_invalid', 'Review the selected pattern collections. A collection or rule is missing or invalid.');
    }
    return null;
}

function hasSafeguardError(details: unknown[], path: string) {
    return details.some(detail => !!detail && typeof detail === 'object' && 'path' in detail && detail.path === path);
}
