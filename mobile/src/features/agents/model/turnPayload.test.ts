import { agentTurnPayload, type AgentTurnInput } from './turnPayload';

const INPUT: AgentTurnInput = {
    text: 'Hello',
    attachments: [{ name: 'a.txt', type: 'text/plain', size: 1, content: 'data:text/plain;base64,eA==' }],
    conversationId: null,
    settings: { modelTier: 'auto', webSearchEnabled: true, knowledgeBaseIds: [], reasoningEffort: null },
    history: [{ role: 'user', content: 'before' }],
};

describe('agentTurnPayload', () => {
    it('leaves the agent its own model unless the tier was overridden', () => {
        expect(agentTurnPayload(INPUT)).not.toHaveProperty('modelTier');
        expect(agentTurnPayload({ ...INPUT, settings: { ...INPUT.settings, modelTier: 'fast' } }).modelTier).toBe('fast');
    });

    it('sends history for a new conversation only', () => {
        expect(agentTurnPayload(INPUT).history).toEqual(INPUT.history);
        expect(agentTurnPayload({ ...INPUT, conversationId: 'c1' })).not.toHaveProperty('history');
    });
});

describe('agentTurnPayload, incognito', () => {
    const INCOGNITO = { ...INPUT, incognito: { sessionId: 'sess-1' } };

    it('names no conversation, sends no files and no memory, and carries the session id', () => {
        const body = agentTurnPayload({ ...INCOGNITO, conversationId: 'c1' });
        expect(body).toMatchObject({
            incognito: true,
            memoryReadEnabled: false,
            memoryWriteEnabled: false,
            testSessionId: 'sess-1',
            attachments: [],
        });
        expect(body.conversationId).toBeUndefined();
    });

    it('carries the whole history on every turn', () => {
        expect(agentTurnPayload({ ...INCOGNITO, conversationId: 'c1' }).history).toEqual(INPUT.history);
    });

    it('does not mark an ordinary chat', () => {
        expect(agentTurnPayload(INPUT)).not.toHaveProperty('incognito');
        expect(agentTurnPayload(INPUT)).not.toHaveProperty('testSessionId');
    });
});
