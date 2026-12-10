/**
 * The direct-chat turn body. The field names are the server's contract
 * (streamTurn.js), and the history rule is agent-hub's: only a new
 * conversation carries its own history.
 */

import { directTurnPayload, type DirectTurnInput } from './turnPayload';

const INPUT: DirectTurnInput = {
    text: 'Hello',
    attachments: [],
    conversationId: null,
    settings: { modelTier: 'auto', webSearchEnabled: true, knowledgeBaseIds: [], reasoningEffort: null },
    history: [{ role: 'user', content: 'before' }],
    memoryEnabled: true,
    activeSkillIds: [],
};

describe('directTurnPayload', () => {
    it('sends history for a new conversation only', () => {
        expect(directTurnPayload(INPUT)).toMatchObject({
            message: 'Hello',
            conversationId: undefined,
            modelTier: 'auto',
            history: [{ role: 'user', content: 'before' }],
            webSearchEnabled: true,
            memoryWriteEnabled: true,
        });
        expect(directTurnPayload({ ...INPUT, conversationId: 'c1' })).toMatchObject({
            conversationId: 'c1',
            history: undefined,
        });
    });

    it('adds knowledge bases, skills and a depth only when there are any', () => {
        const bare = directTurnPayload(INPUT);
        expect(bare).not.toHaveProperty('knowledgeBaseIds');
        expect(bare).not.toHaveProperty('activeSkillIds');
        expect(bare).not.toHaveProperty('reasoningEffort');

        const full = directTurnPayload({
            ...INPUT,
            settings: { ...INPUT.settings, knowledgeBaseIds: ['kb1'], reasoningEffort: 'high' },
            activeSkillIds: ['s1'],
        });
        expect(full).toMatchObject({ knowledgeBaseIds: ['kb1'], activeSkillIds: ['s1'], reasoningEffort: 'high' });
    });

    it('dates relative expressions in the phone’s own zone', () => {
        expect(directTurnPayload(INPUT).timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    });

    it('says out loud whether this message asks for an image', () => {
        expect(directTurnPayload(INPUT).createImage).toBe(false);
        expect(directTurnPayload({ ...INPUT, createImage: true }).createImage).toBe(true);
    });

    it('lets Bee browse websites only while web search is on', () => {
        expect(directTurnPayload(INPUT).browseWebEnabled).toBe(true);
        const off = { ...INPUT.settings, browseWebEnabled: false };
        expect(directTurnPayload({ ...INPUT, settings: off }).browseWebEnabled).toBe(false);
        const noSearch = { ...INPUT.settings, webSearchEnabled: false };
        expect(directTurnPayload({ ...INPUT, settings: noSearch }).browseWebEnabled).toBe(false);
    });

    it('sends the document the chat is about, with every turn of a saved chat too', () => {
        const doc = { id: 'd1', kind: 'deck' as const };
        expect(directTurnPayload({ ...INPUT, conversationId: 'c1', sidePanelDocument: doc }).sidePanelDocument).toEqual(doc);
        expect(directTurnPayload(INPUT)).not.toHaveProperty('sidePanelDocument');
    });
});

describe('directTurnPayload, incognito', () => {
    const INCOGNITO = { ...INPUT, incognito: true, projectId: 'p1', sidePanelDocument: { id: 'd1' } };

    it('carries no conversation, no files, no project and no memory', () => {
        const body = directTurnPayload({ ...INCOGNITO, conversationId: 'c1', attachments: [{ name: 'a', type: 't', size: 1, content: 'x' }] });
        expect(body).toMatchObject({ incognito: true, memoryReadEnabled: false, memoryWriteEnabled: false, attachments: [] });
        expect(body.conversationId).toBeUndefined();
        expect(body).not.toHaveProperty('projectId');
        expect(body).not.toHaveProperty('sidePanelDocument');
    });

    it('sends the whole history every turn, even for a chat that has an id', () => {
        expect(directTurnPayload({ ...INCOGNITO, conversationId: 'c1' }).history).toEqual(INPUT.history);
    });

    it('runs Investigate as Auto, and leaves another tier alone', () => {
        const swarm = { ...INPUT.settings, modelTier: 'swarm' };
        expect(directTurnPayload({ ...INCOGNITO, settings: swarm }).modelTier).toBe('auto');
        expect(directTurnPayload({ ...INCOGNITO, settings: { ...swarm, modelTier: 'thinking' } }).modelTier).toBe('thinking');
        expect(directTurnPayload({ ...INPUT, settings: swarm }).modelTier).toBe('swarm');
    });
});
