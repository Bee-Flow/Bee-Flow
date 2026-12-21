import { useCallback, useRef, useState } from 'react';
import { readEventStream } from '../api/readEventStream';
import { logger } from '../utils/logger';
import { apiFetch } from '@/api/typedRequest';

/**
 * SSE hook for the standalone "build / refine a layer with AI" agent
 * (POST /api/automation/builder/layer-agent) — SEPARATE from the chat
 * builder stream. Drives the Layers panel's instruction box: the user
 * describes a layer, a thinking-model sub-agent builds it, and on completion
 * `send` resolves with the updated definition for the caller to apply.
 *
 * Events handled: builder_session, layer_agent_start, tool_call,
 * layer_agent_done, draft, done, error.
 *
 *   const { state, send, cancel } = useFlowletAgentStream();
 *   const { draft, layerKey, error } = await send({ automationId, instruction, mode });
 *   if (draft) applyDefinition(draft);
 */

/** One tool the sub-agent ran while building the layer. */
interface LayerToolCall {
    layerKey?: string;
    name?: string;
    arguments?: unknown;
    result?: unknown;
}

/** An automation definition, applied by the caller — never read here. */
type AutomationDraft = Record<string, unknown>;

/** The fields this hook reads off the layer agent's SSE events. */
interface LayerAgentEventData {
    layerKey?: string;
    summary?: string;
    outputFields?: unknown[];
    definition?: AutomationDraft;
    automationId?: string;
    draftRevision?: string;
    version?: number;
    error?: string;
}

type FlowletAgentMode = 'create' | 'refine';

export interface FlowletAgentState {
    running: boolean;
    mode: FlowletAgentMode;
    /** Layer key currently being built or refined. */
    activeKey: string | null;
    toolCalls: LayerToolCall[];
    summary: string;
    outputFields: unknown[];
    draft: AutomationDraft | null;
    error: string | null;
}

interface FlowletAgentRequest {
    automationId: string;
    expectedRevision?: string;
    instruction: string;
    mode?: FlowletAgentMode;
    layerKey?: string | null;
    title?: string | null;
}

export interface SavedFlowlet {
    id: string;
    definition: AutomationDraft;
    draftRevision: string;
    version: number;
}

function readSavedFlowlet(data: LayerAgentEventData, automationId: string): SavedFlowlet | undefined {
    const { definition, draftRevision, version } = data;
    if (data.automationId !== automationId || !definition || !draftRevision || typeof version !== 'number') return;
    return { id: automationId, definition, draftRevision, version };
}

interface FlowletAgentOutcome {
    saved?: SavedFlowlet;
    draft: AutomationDraft | null;
    layerKey: string | null;
    error: string | null;
}

export interface UseFlowletAgentStreamReturn {
    state: FlowletAgentState;
    send: (req: FlowletAgentRequest) => Promise<FlowletAgentOutcome>;
    cancel: () => void;
    reset: () => void;
}

const EMPTY: FlowletAgentState = {
    running: false,
    mode: 'create',
    activeKey: null,
    toolCalls: [],
    summary: '',
    outputFields: [],
    draft: null,
    error: null,
};

function abortCurrent(controller: AbortController | null) {
    try { controller?.abort(); } catch (err) { logger.debug('already gone', err); }
}

export default function useFlowletAgentStream(): UseFlowletAgentStreamReturn {
    const [state, setState] = useState<FlowletAgentState>(EMPTY);
    const abortRef = useRef<AbortController | null>(null);

    const cancel = useCallback(() => {
        abortCurrent(abortRef.current);
        setState(s => ({ ...s, running: false }));
    }, []);

    const reset = useCallback(() => setState(EMPTY), []);

    const send = useCallback(async (
        { automationId, expectedRevision, instruction, mode = 'create', layerKey = null, title = null }: FlowletAgentRequest,
    ): Promise<FlowletAgentOutcome> => {
        abortCurrent(abortRef.current);
        const ac = new AbortController();
        abortRef.current = ac;
        setState({ ...EMPTY, running: true, mode, activeKey: layerKey || null });

        let draftEvent: LayerAgentEventData | undefined;
        let finalKey: string | null = layerKey || null;
        let errMsg: string | null = null;
        try {
            const body = { automationId, instruction, mode, layerKey, title, expectedRevision };
            const resp = await apiFetch('POST /api/automation/builder/layer-agent', { body, init: { signal: ac.signal } });
            if (!resp.ok || !resp.body) {
                errMsg = (await safeText(resp)) || `HTTP ${resp.status}`;
                setState(s => ({ ...s, running: false, error: errMsg }));
                return { draft: null, layerKey: finalKey, error: errMsg };
            }
            for await (const { event, data } of readEventStream<LayerAgentEventData>(resp, { signal: ac.signal })) {
                switch (event) {
                    case 'layer_agent_start':
                        setState(s => ({ ...s, activeKey: data.layerKey || s.activeKey }));
                        break;
                    case 'tool_call':
                        setState(s => ({ ...s, toolCalls: [...s.toolCalls, data as LayerToolCall] }));
                        break;
                    case 'layer_agent_done':
                        setState(s => ({ ...s, summary: data.summary || '', outputFields: data.outputFields || [], activeKey: data.layerKey || s.activeKey }));
                        break;
                    case 'draft':
                        draftEvent = data;
                        setState(s => ({ ...s, draft: data.definition || s.draft }));
                        break;
                    case 'done':
                        finalKey = data.layerKey || finalKey;
                        break;
                    case 'error':
                        errMsg = data.error || 'Layer build failed';
                        setState(s => ({ ...s, error: errMsg }));
                        break;
                    default:
                        break;
                }
            }
        } catch (e) {
            if (!(e instanceof Error) || e.name !== 'AbortError') {
                errMsg = (e instanceof Error && e.message) || 'Stream failed';
                setState(s => ({ ...s, running: false, error: errMsg }));
                return { draft: null, layerKey: finalKey, error: errMsg };
            }
        }
        // A newer send() aborted this one and owns the state now: its
        // `running` must not be switched off by the run it replaced.
        if (abortRef.current === ac) setState(s => ({ ...s, running: false }));
        if (ac.signal.aborted) return { draft: null, layerKey: finalKey, error: null };
        return {
            draft: draftEvent?.definition ?? null, saved: draftEvent && readSavedFlowlet(draftEvent, automationId),
            layerKey: finalKey, error: errMsg,
        };
    }, []);

    return { state, send, cancel, reset };
}

async function safeText(r: Response): Promise<string> {
    try {
        const j = await r.json();
        return j.error || JSON.stringify(j);
    } catch { return r.statusText; }
}
