/**
 * What the composer offers depends on the surface: the thread banner and its
 * placeholder, and in the ＋ sheet only the tools this person can use —
 * media when a generator is allowed, apps, voice mode.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { _reset, setCatalogue } from '@/core/i18n';
import type { ComposerExtras } from '@/features/chat/model/composerExtras';
import type { ComposerSettings } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { Composer } from './Composer';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock('@/features/skills', () => ({ useActiveSkills: () => ({ activeSkillIds: [] }) }));
jest.mock('@/features/knowledge', () => ({ useKnowledgeBases: () => ({ data: [], isLoading: false }) }));
jest.mock('@/features/integrations', () => ({
    INTEGRATION_CATALOG: [{ id: 'gmail', label: 'Gmail', description: 'Send and read emails', category: 'Google Workspace' }],
    allowedByOrg: (catalogue: unknown[]) => catalogue,
    useUserSettings: () => ({ data: { enabledApps: null, orgEnabledIntegrations: null } }),
    useSaveEnabledApps: () => ({ mutate: jest.fn() }),
}));

const SETTINGS: ComposerSettings = { modelTier: 'auto', webSearchEnabled: true, knowledgeBaseIds: [], reasoningEffort: null };
const NO_MEDIA = { image: false, music: false, elevenlabs: false, video: false };

async function show(extras: ComposerExtras, onVoice?: () => void) {
    await renderScreen(
        <Composer
            onSend={jest.fn()}
            onStop={jest.fn()}
            streaming={false}
            settings={SETTINGS}
            onSettingsChange={jest.fn()}
            tiers={{}}
            onVoice={onVoice}
            extras={extras}
        />,
    );
}

it('says a send goes into a thread, with the way out', async () => {
    const onExit = jest.fn();
    await show({ thread: { title: 'Q3 planning', onExit } });
    expect(screen.getByText('Q3 planning')).toBeTruthy();
    expect(screen.getByPlaceholderText('Reply to thread...')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Leave this thread'));
    expect(onExit).toHaveBeenCalled();
});

it('lists only the tools this person can use', async () => {
    await show({ mediaGates: NO_MEDIA, apps: true }, jest.fn());
    await fireEvent.press(screen.getByLabelText('Message tools'));
    expect(screen.getByText('Apps')).toBeTruthy();
    expect(screen.getByText('Voice mode')).toBeTruthy();
    expect(screen.queryByText('Create music or video')).toBeNull();
});

it('opens the media panel for an allowed generator, with its settings', async () => {
    await show({ mediaGates: { ...NO_MEDIA, video: true } });
    await fireEvent.press(screen.getByLabelText('Message tools'));
    await fireEvent.press(screen.getByText('Create music or video'));
    expect(screen.getByText('Video Generation')).toBeTruthy();
    expect(screen.getByText('Aspect Ratio')).toBeTruthy();
    expect(screen.getByText('Veo 3.1 (Quality)')).toBeTruthy();
});

it('shows why a knowledge base did not stick', async () => {
    await show({ notice: 'Some of those knowledge bases are not available to you. Nothing was changed.' });
    expect(screen.getByText('Some of those knowledge bases are not available to you. Nothing was changed.')).toBeTruthy();
});

describe('the tools of a private chat', () => {
    const open = async (extras: ComposerExtras) => {
        await show(extras);
        await fireEvent.press(screen.getByLabelText('Message tools'));
    };

    it('adds a document or a meeting only where the surface offers them', async () => {
        await open({ document: { selected: null, onChange: jest.fn() }, meetings: true });
        expect(screen.getByText('From Documents')).toBeTruthy();
        expect(screen.getByText('Bee only reads the document you open here.')).toBeTruthy();
        expect(screen.getByText('From Meetings')).toBeTruthy();
    });

    it('starts a request for a document in the message box, in front of what was typed', async () => {
        await show({ create: true });
        await fireEvent.changeText(screen.getByLabelText('Chat message'), 'the Q3 results');
        await fireEvent.press(screen.getByLabelText('Message tools'));
        await fireEvent.press(screen.getByText('Presentation'));
        expect(screen.getByDisplayValue('Make a presentation about the Q3 results')).toBeTruthy();
    });

    it('offers the Image switch only where an image generator is allowed', async () => {
        await open({ create: true });
        expect(screen.queryByText('Image')).toBeNull();
    });

    it('offers Browse websites next to web search, only where a browser is set up', async () => {
        await open({ browse: true });
        expect(screen.getByText('Browse websites')).toBeTruthy();
    });

    it('lets a chat use a project, and stop using it', async () => {
        const onChange = jest.fn();
        await open({ project: { selected: { id: 'p1', name: 'Tax 2026' }, onChange } });
        await fireEvent.press(screen.getByText('Use a project: Tax 2026'));
        expect(onChange).toHaveBeenCalledWith(null);
    });

    it('takes no files and no media in an incognito chat, and says why', async () => {
        await open({ incognito: true, mediaGates: { ...NO_MEDIA, image: true }, create: true, document: { selected: null, onChange: jest.fn() } });
        expect(screen.getByText(/Attachments are off in an incognito chat/)).toBeTruthy();
        expect(screen.queryByText('From Documents')).toBeNull();
        expect(screen.queryByText('Image')).toBeNull();
        expect(screen.queryByText('Presentation')).toBeNull();
    });

    it('sends the Image switch with the message', async () => {
        const onSend = jest.fn();
        await renderScreen(
            <Composer
                onSend={onSend}
                onStop={jest.fn()}
                streaming={false}
                settings={SETTINGS}
                onSettingsChange={jest.fn()}
                tiers={{}}
                extras={{ mediaGates: { ...NO_MEDIA, image: true }, create: true }}
            />,
        );
        await fireEvent.press(screen.getByLabelText('Message tools'));
        await fireEvent(screen.getByText('Image'), 'valueChange', true);
        await fireEvent.changeText(screen.getByLabelText('Chat message'), 'a bee on a flower');
        await fireEvent.press(screen.getByLabelText('Send message'));
        expect(onSend).toHaveBeenCalledWith('a bee on a flower', [], { createImage: true });
    });
});

describe('in the app’s language', () => {
    afterEach(() => _reset());

    it('asks with the web’s own placeholder, which the catalogue translates', async () => {
        setCatalogue('nl', { 'chat.composer.placeholder_direct': 'Bericht aan AI...' });
        await show({});
        expect(screen.getByPlaceholderText('Bericht aan AI...')).toBeTruthy();
    });

    it('says the ＋ sheet’s sections and the web-search privacy line through the catalogue', async () => {
        setCatalogue('nl', {
            'chat.composer.tools_web_search': 'Zoeken op het web',
            'mobile.chat.web_search_hint': 'Als dit aan staat, kan deze vraag je server verlaten.',
            'chat.composer.kb_panel_title': 'Kennisbanken',
            'chat.composer.skills': 'Vaardigheden',
            'mobile.chat.skills_none': 'Geen ingeschakeld.',
        });
        await show({});
        await fireEvent.press(screen.getByLabelText('Message tools'));
        expect(screen.getByText('Zoeken op het web')).toBeTruthy();
        expect(screen.getByText('Als dit aan staat, kan deze vraag je server verlaten.')).toBeTruthy();
        expect(screen.getByText('KENNISBANKEN')).toBeTruthy();
        expect(screen.getByText('VAARDIGHEDEN')).toBeTruthy();
        expect(screen.getByText('Geen ingeschakeld.')).toBeTruthy();
    });
});
