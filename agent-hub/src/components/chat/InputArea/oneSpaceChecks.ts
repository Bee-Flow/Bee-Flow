import { oneSpaceId, oneSpaceRecord, plainOneSpaceText, type InteractivePage } from '@/utils/oneSpacePage';

export type State = 'pending' | 'submitting' | 'completed' | 'declined' | 'expired' | 'failed';
export interface Preview { id: string; label: string; summary: string[] }
export interface Approval extends Preview {
    state: State;
    rememberIn?: string;
    decide: (approved: boolean) => void;
    dismiss: () => void;
}

export interface NativeRequest extends Preview {
    name: string;
    askApproval?: true;
    conversationId: string;
    expiresAt: number;
}
export interface Context {
    sessionId: string;
    grants?: Set<string>;
    conversationId: string | null;
    // The first conversation gets its ID just before the first tool call.
    current: () => { page: InteractivePage; conversationId: string } | null;
    publish: (message: Record<string, unknown>) => void;
    show: (approval: Approval | null) => void;
}

const common = ['id', 'pageId', 'conversationId', 'label'];
const actionKeys = [...common, 'kind', 'controlId', 'requiresApproval', 'value'];
const nativeKeys = [...common, 'name', 'summary', 'expiresAt'];
const flowNativeKeys = [...nativeKeys, 'askApproval'];

export function nativeRequest(raw: unknown, page: InteractivePage, conversationId: string): NativeRequest | null {
    if (!oneSpaceRecord(raw, page.flow ? flowNativeKeys : nativeKeys) || raw.pageId !== page.pageId || raw.conversationId !== conversationId) return null;
    if ('askApproval' in raw && raw.askApproval !== true) return null;
    const { id, label, name, summary, expiresAt } = raw;
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return null;
    if (typeof name !== 'string' || !/^nextcloud_[a-z0-9_]{1,80}$/.test(name) || !plainOneSpaceText(label, 100)) return null;
    if (!validSummary(summary) || !validExpiry(expiresAt)) return null;
    const item: NativeRequest = { id, name, label, summary: [...summary], expiresAt, conversationId };
    if (raw.askApproval === true) item.askApproval = true;
    return item;
}

export function validExpiry(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > Date.now() && value <= Date.now() + 600000;
}

function validSummary(value: unknown): value is string[] {
    return Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every(row => plainOneSpaceText(row, 300));
}

function matchingControl(snapshot: InteractivePage, current: InteractivePage, data: Record<string, unknown>) {
    const control = snapshot.controls.find(item => item.id === data.controlId && item.kind === data.kind);
    if (!control || (data.label !== undefined && control.label !== data.label)) return;
    return current.controls.find(item =>
        item.id === control.id && item.kind === control.kind && item.label === control.label);
}

// No addresses, invisible directional marks, markup or credential-like
// fragments in a value that leaves this frame, even when the host is older.
function fillText(value: unknown): value is string {
    return plainOneSpaceText(value, 500)
        && !/[<>@\u200c-\u200f]|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12,}|[A-Za-z0-9_-]{48,}/iu.test(value);
}

// In the negotiated modes the host owns local grants. A true flag is a
// mandatory review, even with Full access. Never relax the legacy policy.
function reviewRequired(snapshot: InteractivePage, current: InteractivePage, kind: string, requested: boolean) {
    if (snapshot.flow && current.flow && snapshot.approval === current.approval
        && (snapshot.approval === 'all' || snapshot.approval === 'remember')) return requested;
    return requested || kind === 'activate' || snapshot.approval !== 'safe' || current.approval !== 'safe';
}

export function pageAction(raw: unknown, snapshot: InteractivePage, current: InteractivePage, conversationId: string) {
    if (!oneSpaceRecord(raw, actionKeys) || raw.pageId !== snapshot.pageId || raw.conversationId !== conversationId) return;
    const { id, requiresApproval, value } = raw;
    if (!oneSpaceId(id) || typeof requiresApproval !== 'boolean') return;
    const control = matchingControl(snapshot, current, raw);
    if (!control) return;
    if (control.kind === 'fill' ? !fillText(value) : 'value' in raw) return;
    // Only the visible control reference and, for an input, its proposed text.
    // No model output, prompt, selector, target URL, account or chat metadata.
    return {
        label: control.label,
        message: {
            type: 'bee-flow:page-action', version: 1, id, pageId: current.pageId,
            controlId: control.id, kind: control.kind, ...(control.kind === 'fill' ? { value } : {}),
            requiresApproval: reviewRequired(snapshot, current, control.kind, requiresApproval),
        },
    };
}

export const outcomes = { applied: 'completed', denied: 'declined', stale: 'expired', busy: 'failed', failed: 'failed' } as const;
