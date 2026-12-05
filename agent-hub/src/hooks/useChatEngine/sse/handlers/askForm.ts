import type { SseHandlerMap } from '../handlerTypes';

/**
 * `ask_form`: the AI asked with buttons or a small form (`ask_user`, server core/conversation/askForm.mts). The card
 * hangs on the answer being written (components/chat/askForm); one per answer, the first one wins.
 */
export const askFormHandlers: SseHandlerMap = {
    ask_form(ctx, data, ids) {
        const form = data?.form;
        if (!form || typeof form !== 'object') return;
        ctx.setMessages(prev => prev.map(m => (m.id === ids.assistantMsgId && !m.askForm ? { ...m, askForm: form as Record<string, unknown> } : m)));
    },
};
