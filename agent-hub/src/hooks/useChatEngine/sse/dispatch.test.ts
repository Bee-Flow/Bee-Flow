import { describe, expect, it, vi } from 'vitest';

import { buildHandlerTable, dispatchSSEEvent, SSE_HANDLERS } from './dispatch';
import type { SseDispatchContext, SseDispatchIds, SseEventData } from '../types';

/** Every `case` label of the switch the handler table replaced, plus events added since (document_open). */
const SWITCH_EVENTS = [
    // Since the switch: the one offer of "it notices what you repeat" (handlers/cowork.ts).
    'cowork_suggestion',
    // Since the switch: what the chat could read of each file of the user turn (handlers/attachments.ts).
    'attachments_read',
    // Since the switch: the state of the chat's earlier files for this answer (handlers/attachments.ts).
    'chat_sources',
    // Since the switch: pages of a file the AI saw as pictures, with what was covered (handlers/filePictures.ts).
    'file_pictures',
    // Since the switch: the AI's questions as a card with buttons or a small form (handlers/askForm.ts).
    'ask_form',
    // Since the switch: an A2UI surface the AI showed or changed (handlers/a2ui.ts).
    'a2ui',
    // Since the switch: a shared project thread busy with a colleague's turn (handlers/content.ts).
    'turn_busy',
    // Since the switch: an agent chat's title, after `done` (handlers/content.ts).
    'title_generated',
    // Since the switch: the answer stopped at the output length limit (handlers/content.ts).
    'length_limit',
    // Since the switch: the card of a finished web search, its sources and kept photos (handlers/webResults.ts).
    'web_results',
    'ping', 'content', 'phase', 'thinking_start', 'thinking', 'thinking_stop',
    // The Investigate tier (handlers/swarm.ts): the old clarification and worker-content events are gone,
    // and swarm_plan, swarm_sources and swarm_review are new.
    'content_replace', 'content_redact', 'swarm_started', 'swarm_phase_started',
    'swarm_phase_completed', 'swarm_plan', 'swarm_completed',
    'swarm_worker_started', 'swarm_sources', 'swarm_worker_tool', 'swarm_review',
    'swarm_worker_completed', 'session_skills_bootstrap_started', 'session_skills_bootstrapped',
    'session_skills_updated', 'session_skill_completed', 'tool_confirm', 'test_chat',
    'tool_pending', 'tool_pending_clear', 'tool_start', 'tool_end', 'browser_session_queued', 'browser_session_start',
    'browser_frame', 'browser_action', 'browser_session_end', 'model_selected',
    'document_truncated', 'email_draft', 'linkedin_draft', 'calendar_draft', 'contacts_draft',
    'keep_draft', 'map_embed', 'image', 'audio', 'file', 'video', 'kb_sources', 'memory_used',
    'rule_attribution', 'workspace_update', 'notebook_doc_update', 'slides_deck_update',
    'slides_theme_update', 'notebook_source_added', 'history_locked', 'webpage_doc_update',
    'webpage_source_added', 'webpage_extra_update', 'webpage_extra_deleted', 'document_update',
    'document_suggestions', 'document_open', 'webpage_db_update', 'webpage_framework_changed',
    'webpage_runtime_changed', 'webpage_plan_proposed', 'slides_source_added', 'sheet_update',
    'sheet_source_added', 'proposal_blocks_update', 'done', 'error', 'dlp_preview',
    'dlp_attachment_preview', 'dlp_resolved', 'pii_tokenized', 'privacy_payload',
    'privacy_response_raw', 'privacy_token_map', 'tokenisation_info', 'dlp_blocked',
    'guardrail_violation', 'guardrail_blocked',
];

const ids = { assistantMsgId: 'a', activeIdRef: { current: 'a' } } as unknown as SseDispatchIds;

describe('SSE handler table', () => {
    it('handles exactly the events the old switch handled', () => {
        expect([...SSE_HANDLERS.keys()].sort()).toEqual([...SWITCH_EVENTS].sort());
    });

    it('refuses an event claimed by two families', () => {
        const noop = () => {};
        expect(() => buildHandlerTable([{ done: noop }, { done: noop }])).toThrow(/done/);
    });

    it('ignores an unknown event, including Object.prototype names', () => {
        const setMessages = vi.fn();
        const ctx = { setMessages } as unknown as SseDispatchContext;
        for (const event of ['no_such_event', 'toString', 'constructor', '__proto__']) {
            expect(() => dispatchSSEEvent(ctx, event, {} as SseEventData, ids)).not.toThrow();
        }
        expect(setMessages).not.toHaveBeenCalled();
    });

    it('passes ctx, data and ids to the handler of the event', () => {
        const setMessages = vi.fn();
        const ctx = { setMessages } as unknown as SseDispatchContext;
        dispatchSSEEvent(ctx, 'map_embed', { url: 'u' } as SseEventData, ids);
        expect(setMessages).toHaveBeenCalledTimes(1);
    });
});

describe('live browser preview', () => {
    /** Runs events through the handlers against one assistant message and returns its preview. */
    function previewAfter(events: Array<[string, Record<string, unknown>]>) {
        let messages: Array<Record<string, unknown>> = [{ id: 'a', role: 'assistant', content: '' }];
        const setMessages = (update: (prev: typeof messages) => typeof messages) => { messages = update(messages); };
        const ctx = { setMessages } as unknown as SseDispatchContext;
        for (const [event, data] of events) dispatchSSEEvent(ctx, event, data as SseEventData, ids);
        return messages[0].browserPreview as Record<string, unknown>;
    }

    it('keeps the address of the page in the latest frame', () => {
        const preview = previewAfter([
            ['browser_session_start', { sessionId: 's', url: 'https://start.example/', task: 'Find the opening hours' }],
            ['browser_frame', { sessionId: 's', b64: 'AAA', url: 'https://start.example/hours' }],
            ['browser_frame', { sessionId: 's', b64: 'BBB', url: 'https://other.example/contact' }],
        ]);
        expect(preview.url).toBe('https://other.example/contact');
        expect(preview.frame).toBe('BBB');
    });

    it('keeps the last address when a frame carries none or a blank page', () => {
        const preview = previewAfter([
            ['browser_session_start', { sessionId: 's', url: 'https://start.example/', task: 't' }],
            ['browser_frame', { sessionId: 's', b64: 'AAA' }],
            ['browser_frame', { sessionId: 's', b64: 'BBB', url: 'about:blank' }],
        ]);
        expect(preview.url).toBe('https://start.example/');
    });
});

