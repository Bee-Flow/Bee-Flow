// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeChatTool } from './chatToolCallDisplay';
import { integrationStepTitle, integrationVerb } from './integrationSteps';

const entry = (name: string, extra = {}) => ({ name, args: {}, status: 'done', ...extra });

describe('a step in a connected app', () => {
    it('says the app and what was done there, not the tool id in title case', () => {
        expect(describeChatTool(entry('nextcloud_calendar_list_events')).title).toBe('Looked in Nextcloud Calendar');
        expect(describeChatTool(entry('nextcloud_deck_create_card')).title).toBe('Added to Nextcloud Deck');
        expect(describeChatTool(entry('nextcloud_deck_update_card')).title).toBe('Changed in Nextcloud Deck');
        expect(describeChatTool(entry('nextcloud_deck_delete_card')).title).toBe('Removed from Nextcloud Deck');
        expect(describeChatTool(entry('nextcloud_talk_send_message')).title).toBe('Sent with Nextcloud Talk');
    });
    it('is said as going on while it runs', () => {
        expect(describeChatTool(entry('nextcloud_calendar_list_events', { status: 'running' }), { streaming: true }).title).toBe('Looking in Nextcloud Calendar');
    });
    it('keeps the one readable argument as its detail', () => {
        expect(describeChatTool(entry('nextcloud_calendar_search_events', { args: { query: 'board meeting' } }))).toMatchObject({ title: 'Looked in Nextcloud Calendar', detail: 'board meeting' });
    });
    it('says only that the app was used when the name tells nothing', () => {
        expect(integrationStepTitle('nmbrs_payslips', 'NMBRS', null)).toBe('Used NMBRS');
    });
    it("lets the server's effect overrule the name", () => {
        expect(integrationVerb('nextcloud_convert_file', 'reads')).toBe('looked');
        expect(integrationVerb('gmail_get_and_archive', 'writes')).toBe('used');
        expect(integrationVerb('gmail_compose', 'sends')).toBe('sent');
        expect(describeChatTool(entry('nextcloud_status_get', { effect: 'writes' })).title).toBe('Used Nextcloud Status');
    });
    it('leaves a tool of no known app its own name', () => {
        expect(describeChatTool(entry('mcp_server_list_things')).title).toBe('Mcp Server List Things');
        expect(describeChatTool(entry('some_tool')).title).toBe('Some Tool');
    });
});

describe('a call the model is still writing', () => {
    it('reads as the step going on', () => {
        expect(describeChatTool({ name: 'create_word_document', status: 'preparing' }, { streaming: true })).toMatchObject({ title: 'Making a Word document', status: 'running' });
    });
});
