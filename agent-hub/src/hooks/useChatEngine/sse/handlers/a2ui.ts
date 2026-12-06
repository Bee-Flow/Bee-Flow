import type { SseHandlerMap } from '../handlerTypes';

/**
 * `a2ui`: the AI showed or changed an A2UI surface (`show_ui`, or an MCP tool's interface). The messages, already
 * validated by the server, join the `a2ui` list of the answer being written, in order (components/chat/a2ui).
 */
export const a2uiHandlers: SseHandlerMap = {
    a2ui(ctx, data, ids) {
        const messages = data?.messages;
        if (!Array.isArray(messages) || messages.length === 0) return;
        ctx.setMessages(prev => prev.map(m => (m.id === ids.assistantMsgId ? { ...m, a2ui: [...(m.a2ui ?? []), ...messages] } : m)));
    },
};
