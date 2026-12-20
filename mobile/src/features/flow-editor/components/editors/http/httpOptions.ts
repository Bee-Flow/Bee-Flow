import type { FormDraft } from '@/features/flow-editor/formState';
import { findAtAddress, inlineSpot } from '@/features/flow-editor/model/outline/nested';

import { methodOf } from './httpModel';
import { allowsSavedWait } from '../shared/allowsSavedWait';
import { recordOf } from '../shared/list';
import type { StepEditorProps } from '../types';

export const DEFAULT_STATUSES = '200-299';

export function hasResponseOptions(draft: FormDraft): boolean {
    return !!(draft.httpPagination || draft.sendWaitCallback || draft.encodeUrlValues)
        || draft.acceptedStatuses != null || draft.blockPrivateTargets === false
        || (draft.timeoutMs != null && draft.timeoutMs !== 10_000)
        || !!(draft.parseResponse && draft.parseResponse !== 'auto');
}

/** The first successful branch makes one attempt and defaults to accepting only 2xx. */
export function firstResponse({ step, ctx }: Pick<StepEditorProps, 'step' | 'ctx'>): boolean {
    const parent = inlineSpot(ctx.definition, ctx.stepAddress ?? step.id)?.container;
    const group = parent ? findAtAddress(ctx.definition, parent) : null;
    return group?.type === 'parallel' && group.joinMode === 'firstSuccess';
}

export function statusMode(draft: FormDraft, first: boolean): 'legacy' | '200-299' | 'all' | 'custom' {
    if (draft.sendWaitCallback) return DEFAULT_STATUSES;
    const policy = draft.acceptedStatuses;
    if (policy == null) return draft.httpPagination || first ? DEFAULT_STATUSES : 'legacy';
    return policy === DEFAULT_STATUSES || policy === 'all' ? policy : 'custom';
}

/** Keep intermediate text editable. Only complete codes and increasing ranges are valid. */
export function validStatuses(spec: string): boolean {
    if (spec.length > 200) return false;
    return spec.split(',').every((part) => {
        const [low = '', high = low, extra] = part.split('-').map((code) => code.trim());
        return extra === undefined && /^[1-5][0-9]{2}$/.test(low) && /^[1-5][0-9]{2}$/.test(high) && low <= high;
    });
}

export function canPage(draft: FormDraft, first: boolean): boolean {
    return !first && !draft.sendWaitCallback && methodOf(draft) === 'GET' && draft.parseResponse !== 'never'
        && draft.blockPrivateTargets !== false && !draft.askOnce && !draft.cacheInto;
}

/** Preserve list location and safety cap across modes, never stale cursor or offset fields. */
export function pageModePatch(draft: FormDraft, mode: string): FormDraft {
    if (mode === 'off') return { httpPagination: null };
    const { itemsPath, maxPages } = recordOf(draft.httpPagination);
    return {
        ...(draft.acceptedStatuses == null ? { acceptedStatuses: DEFAULT_STATUSES } : {}),
        httpPagination: { mode, ...(itemsPath != null ? { itemsPath } : {}), ...(maxPages != null ? { maxPages } : {}) },
    };
}

export function pageValue(page: FormDraft, key: string, value: string | number): FormDraft {
    const next = { ...page };
    if (value === '') delete next[key];
    else next[key] = value;
    return next;
}

/** The server looks only at the one direct success edge, ignoring an on_error branch. */
export function callbackDestination({ ctx, step, draft }: StepEditorProps): boolean {
    if (typeof draft.url !== 'string' || !draft.url.startsWith('https://') || draft.url.includes('{{')) return false;
    const outgoing = ctx.definition.edges.filter((edge) => edge.from === step.id && edge.label !== 'on_error');
    const target = outgoing.length === 1 && ctx.definition.steps.find((node) => node.id === outgoing[0]?.to);
    return !!target && target.type === 'wait' && target.waitMode === 'callback' && !target.disabled;
}

export function callbackAvailable({ ctx, draft }: StepEditorProps): boolean {
    return methodOf(draft) === 'POST' && allowsSavedWait(ctx) && !draft.forEach && !draft.httpPagination;
}
