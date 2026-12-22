import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Each picker is a button that picks the model its row offers next.
vi.mock('../shared/SearchableModelSelect', () => ({
    default: ({ label, onChange }: { label?: string; onChange: (pick: { modelId: string; providerId: string }) => void }) => (
        <button type="button" data-testid="picker" onClick={() => onChange({ modelId: 'qwen3:8b', providerId: 'p1' })}>{label}</button>
    ),
}));

import ChatModelTiersConfig from './ChatModelTiersConfig';
import type { CatalogModel } from './chatModelTiers/tierTypes';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fetchMock = vi.fn();

beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => json({}));
    vi.stubGlobal('fetch', fetchMock);
});

const MISTRAL = { id: 'mistral-large-latest', providerName: 'Mistral', providerType: 'mistral' };
const LOCAL = { id: 'qwen3:8b', providerName: 'Ollama', providerType: 'ollama', local: true };

/** The POST requests, as `path → body`. */
const posts = () => fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    .map(([url, init]) => [String(url).replace(/^.*\/ai\/config\//, ''), JSON.parse(String((init as RequestInit).body))]);

describe('ChatModelTiersConfig: the Claude models block', () => {
    it('is hidden when no configured chat model is a Claude model', async () => {
        render(<ChatModelTiersConfig allModels={[MISTRAL, LOCAL]} />);
        expect(await screen.findByText('Background models')).toBeTruthy();
        expect(screen.queryByText('Claude models')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Apply all recommended' })).toBeNull();
        expect(screen.queryByText('Reliability')).toBeNull();
    });

    it('is shown once one Claude model is configured, also when it comes through another provider', async () => {
        render(<ChatModelTiersConfig allModels={[MISTRAL, { id: 'claude-sonnet-4-6@20250929', providerName: 'Vertex', providerType: 'vertex' }]} />);
        expect(await screen.findByText('Claude models')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Apply all recommended' })).toBeTruthy();
        expect(screen.getByText('Reliability')).toBeTruthy();
    });
});

describe('ChatModelTiersConfig: one draft, one save bar', () => {
    it('shows image generation alongside the tiers and background models', async () => {
        render(<ChatModelTiersConfig allModels={[MISTRAL, LOCAL]} />);
        await screen.findByText('Background models');
        const headings = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
        expect(headings).toEqual(['Chat Model Tiers', 'EU Chat Model Tiers', 'Image generation', 'Custom Tiers', 'Background models', 'Automations']);
        // Nothing changed yet: no save bar, and no Save button of its own on any section.
        expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    });

    it('stores only the parts that changed, with one Save, and the bar goes away', async () => {
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[MISTRAL, LOCAL]} />);
        await screen.findByText('Background models');
        const tierRow = screen.getAllByRole('heading', { level: 3 })[0].closest('section') as HTMLElement;
        await user.click(within(tierRow).getAllByTestId('picker')[0]);
        const automations = screen.getByRole('heading', { name: 'Automations' }).closest('section') as HTMLElement;
        await user.click(within(automations).getAllByTestId('picker')[0]);

        expect(screen.getByText('Unsaved changes')).toBeTruthy();
        fetchMock.mockClear();
        fetchMock.mockImplementation(async (url: string) => json(String(url).includes('ai-step-model') ? { success: true, modelId: 'qwen3:8b' } : { success: true }));
        await user.click(screen.getByRole('button', { name: 'Save changes' }));

        await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved'));
        const sent = posts();
        expect(sent.map(([path]) => path).sort()).toEqual(['ai-step-model', 'chat-models']);
        expect(sent.find(([path]) => path === 'chat-models')?.[1].fast.modelId).toBe('qwen3:8b');
        expect(sent.find(([path]) => path === 'ai-step-model')?.[1]).toEqual({ modelId: 'qwen3:8b' });
        expect(screen.queryByText('Unsaved changes')).toBeNull();
    });

    it('saves the chosen image models with the same Save button', async () => {
        const models = [
            { id: 'gemini-3.1-flash-image-preview', label: 'Flash Image', provider: 'google', allowed: true },
            { id: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare', provider: 'openai', allowed: true },
        ];
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (!url.endsWith('/image-generation')) return json({});
            if (init?.method !== 'PUT') return json({ models });
            return json({ models: [{ ...models[0], allowed: false }, models[1]] });
        });

        const user = userEvent.setup();
        render(<ChatModelTiersConfig />);
        await user.click(await screen.findByRole('checkbox', { name: 'Flash Image' }));
        expect(screen.getByRole('checkbox', { name: 'GPT Image 2.6 Flare' })).toBeDisabled();
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
        const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
        expect(put?.[0]).toMatch(/\/ai\/config\/image-generation$/);
        expect(JSON.parse(String(put?.[1].body))).toEqual({ allowedModels: ['gpt-image-2.6-flare'] });
        expect(screen.getByRole('checkbox', { name: 'Flash Image' })).not.toBeChecked();
    });

    it('a refused part stays in the draft and the bar says so', async () => {
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[MISTRAL, LOCAL]} />);
        await screen.findByText('Background models');
        const automations = screen.getByRole('heading', { name: 'Automations' }).closest('section') as HTMLElement;
        await user.click(within(automations).getAllByTestId('picker')[0]);
        fetchMock.mockImplementation(async () => json({ error: 'Model "qwen3:8b" not found in any configured provider' }, 400));
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(screen.getByRole('status').textContent).toContain('not found in any configured provider'));
        expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    });

    it('Discard puts the draft back to what is stored', async () => {
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[MISTRAL, LOCAL]} />);
        await screen.findByText('Background models');
        const automations = screen.getByRole('heading', { name: 'Automations' }).closest('section') as HTMLElement;
        await user.click(within(automations).getAllByTestId('picker')[0]);
        expect(within(automations).getAllByTestId('picker')[0].textContent).toBe('qwen3:8b');
        await user.click(screen.getByRole('button', { name: 'Discard' }));
        expect(within(automations).getAllByTestId('picker')[0].textContent).toBe('— Use the step\'s own tier —');
        expect(screen.queryByText('Unsaved changes')).toBeNull();
    });
});

describe('ChatModelTiersConfig: speed', () => {
    const model: CatalogModel = { id: 'gpt-5.6', providerName: 'OpenAI', serviceTiers: ['default', 'fast'] };
    const euModel: CatalogModel = { id: 'eu-chat', providerName: 'EU Hosted', serviceTiers: ['default', 'ultrafast'] };
    const section = (name: string) => within(screen.getByRole('heading', { name }).closest('section')!);

    it('saves speed independently and restores the saved selection on discard', async () => {
        fetchMock.mockImplementation(async (url: string) => json(url.endsWith('/chat-models')
            ? { fast: { modelId: model.id, reasoningEffort: 'high' } }
            : {}));
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[model, LOCAL]} />);
        const tiers = section('Chat Model Tiers');
        const picker = tiers.getAllByTestId('picker')[0];
        await user.click(tiers.getByRole('button', { name: 'Settings for Fast' }));
        const speed = await tiers.findByRole('combobox', { name: 'Speed' });
        expect(speed).toHaveValue('');
        expect(speed).toHaveAccessibleDescription('Higher speeds may cost more or use more of your allowance.');
        expect(within(speed).getAllByRole('option').map(option => option.textContent)).toEqual(['Provider default', 'Standard', 'Fast']);

        await user.selectOptions(speed, 'fast');
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
        expect(posts().at(-1)).toEqual(['chat-models', { fast: { modelId: model.id, reasoningEffort: 'high', serviceTier: 'fast' } }]);

        await user.click(picker);
        expect(tiers.queryByRole('combobox', { name: 'Speed' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Discard' }));
        expect(tiers.getByRole('combobox', { name: 'Speed' })).toHaveValue('fast');

        await user.click(picker);
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(posts().at(-1)).toEqual(['chat-models', { fast: { modelId: LOCAL.id, reasoningEffort: 'high' } }]));
    });

    it('opens supported EU settings by keyboard and preserves an unset speed', async () => {
        fetchMock.mockImplementation(async (url: string) => json(url.endsWith('/chat-models-eu')
            ? { fast: { modelId: euModel.id, serviceTier: 'ultrafast' }, thinking: { modelId: LOCAL.id } }
            : {}));
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[euModel, LOCAL]} />);
        const eu = section('EU Chat Model Tiers');
        const settings = await eu.findByRole('button', { name: 'Settings for Fast' });
        expect(eu.getAllByRole('button', { name: /^Settings for / })).toEqual([settings]);
        settings.focus();
        await user.keyboard('{Enter}');
        expect(settings).toHaveAttribute('aria-expanded', 'true');
        await user.tab();
        const speed = eu.getByRole('combobox', { name: 'Speed' });
        expect(speed).toHaveFocus();
        expect(speed).toHaveValue('ultrafast');
        expect(within(speed).queryByRole('option', { name: 'Fast' })).toBeNull();
        await user.selectOptions(speed, '');
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(posts().at(-1)).toEqual(['chat-models-eu', {
            fast: { modelId: euModel.id }, thinking: { modelId: LOCAL.id },
        }]));
    });

    it('can reset unavailable saved speeds without replacing any models', async () => {
        const standard = { modelId: model.id, serviceTier: 'ultrafast' };
        const eu = { modelId: LOCAL.id, serviceTier: 'fast' };
        const custom = { id: 'custom:work', label: 'Work', modelId: model.id, euModelId: LOCAL.id };
        const responses = {
            'chat-models': { fast: standard },
            'chat-models-eu': { fast: eu },
            'custom-chat-models': { tiers: [{ ...custom, euServiceTier: 'fast' }] },
        };
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => json(init?.method === 'POST'
            ? JSON.parse(String(init.body))
            : responses[url.split('/').at(-1) as keyof typeof responses] ?? {}));

        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[model, LOCAL]} />);
        const cases = [
            ['Chat Model Tiers', 'Fast', 'Ultrafast', 'ultrafast'],
            ['EU Chat Model Tiers', 'Fast', 'Fast', 'fast'],
            ['Custom Tiers: EU override', 'Work', 'Fast', 'fast'],
        ];
        for (const [heading, tier, speedName, serviceTier] of cases) {
            await screen.findByRole('heading', { name: heading });
            const settings = section(heading);
            await user.click(await settings.findByRole('button', { name: `Settings for ${tier}` }));
            const speed = await settings.findByRole('combobox', { name: 'Speed' });
            expect(speed).toHaveValue(serviceTier);
            expect(within(speed).getByRole('option', { name: `${speedName} (unavailable)` })).toBeDisabled();
            await user.selectOptions(speed, '');
        }

        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
        expect(Object.fromEntries(posts())).toEqual({
            'chat-models': { fast: { modelId: model.id } },
            'chat-models-eu': { fast: { modelId: LOCAL.id } },
            'custom-chat-models': { tiers: [custom] },
        });
    });

    it('keeps custom speeds separate when saving and switching the EU model', async () => {
        const tier = { id: 'custom:work', label: 'Work', modelId: model.id, euModelId: euModel.id, serviceTier: 'fast' };
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (!url.endsWith('/custom-chat-models')) return json({});
            return json(init?.method === 'POST' ? JSON.parse(String(init.body)) : { tiers: [tier] });
        });
        const user = userEvent.setup();
        render(<ChatModelTiersConfig allModels={[model, euModel, LOCAL]} />);
        await screen.findByRole('heading', { name: 'Custom Tiers: EU override' });
        const custom = section('Custom Tiers');
        const eu = section('Custom Tiers: EU override');
        await user.click(custom.getByRole('button', { name: 'Settings for Work' }));
        await user.click(eu.getByRole('button', { name: 'Settings for Work' }));
        expect(custom.getByRole('combobox', { name: 'Speed' })).toHaveValue('fast');
        const euSpeed = eu.getByRole('combobox', { name: 'Speed' });
        expect(euSpeed).toHaveValue('');
        await user.selectOptions(euSpeed, 'ultrafast');
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'));
        expect(posts().at(-1)).toEqual(['custom-chat-models', { tiers: [{ ...tier, euServiceTier: 'ultrafast' }] }]);

        await user.click(eu.getByTestId('picker'));
        expect(eu.queryByRole('combobox', { name: 'Speed' })).toBeNull();
        expect(custom.getByRole('combobox', { name: 'Speed' })).toHaveValue('fast');
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        await waitFor(() => expect(posts().at(-1)).toEqual(['custom-chat-models', { tiers: [{ ...tier, euModelId: LOCAL.id }] }]));

        await user.click(custom.getByTestId('picker'));
        expect(custom.queryByRole('combobox', { name: 'Speed' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        const { serviceTier: _serviceTier, ...withoutSpeed } = tier;
        await waitFor(() => expect(posts().at(-1)).toEqual(['custom-chat-models', {
            tiers: [{ ...withoutSpeed, modelId: LOCAL.id, euModelId: LOCAL.id }],
        }]));
    });
});
