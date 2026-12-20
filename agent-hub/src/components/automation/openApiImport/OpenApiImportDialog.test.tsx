import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import OpenApiImportDialog from './OpenApiImportDialog';

const base = 'https://inventory.example.test';
const json = JSON.stringify({
    openapi: '3.0.1', servers: [{ url: base }], paths: {
        '/orders': { get: { description: 'private data' }, post: { servers: [{ url: 'https://other.example.test' }] } },
        '/bad': { get: { parameters: [{ in: 'cookie', name: 'session' }] } },
    },
});

it('waits for explicit destination confirmation, saves only selected drafts and reports an unconfirmed save', async () => {
    const user = userEvent.setup();
    const create = vi.fn().mockResolvedValueOnce({ step: { id: 'saved' } }).mockResolvedValueOnce({});
    const onSaved = vi.fn(), openDraft = vi.fn();
    render(<OpenApiImportDialog onSaved={onSaved} openDraft={openDraft} create={create} onClose={vi.fn()} />);
    const file = screen.getByLabelText('OpenAPI file');
    await user.upload(file, new File(['{}'], 'bad.json', { type: 'application/json' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    await user.upload(file, new File([json], 'api.json', { type: 'application/json' }));
    await user.click(await screen.findByRole('checkbox', { name: 'GET /orders' }));
    expect(screen.getByText(/Skipped 1 unsupported/)).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save private drafts' }) as HTMLButtonElement;
    const review = screen.getByRole('checkbox', { name: /I checked/ });
    expect(save.disabled).toBe(true);
    await user.click(review);
    expect(save.disabled).toBe(false);
    await user.click(screen.getByRole('checkbox', { name: 'POST /orders' }));
    expect(save.disabled).toBe(true);
    await user.click(review);
    await user.type(screen.getByRole('textbox', { name: /HTTPS base URL/ }), '/v2');
    expect(save.disabled).toBe(true);
    expect(create).not.toHaveBeenCalled();
    await user.click(review);
    await user.click(save);
    expect(await screen.findByText(/Could not confirm/)).toBeTruthy();
    expect(create).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(create.mock.calls)).not.toContain('private data');
    expect(create.mock.calls[0][0].definition.steps[0].url).toBe(base + '/v2/orders');
    expect(onSaved).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Open draft' }));
    expect(openDraft).toHaveBeenCalledWith('saved');
});
