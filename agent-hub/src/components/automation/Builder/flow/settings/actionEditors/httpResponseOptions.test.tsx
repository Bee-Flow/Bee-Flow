import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { buildStepFromPayload } from '@/components/automation/Builder/applyAddNode';
import { buildPatch, extractFormState } from '../formState';
import type { FormRecord } from '../formState/types';
import { HttpRequestFields } from './httpRequestFields';
import { HttpResponseOptions } from './httpResponseOptions';

function setup(over: FormRecord = {}, full = false, mainFlow = true) {
    const step = { type: 'http_request', method: 'GET', url: 'https://inventory.example/items', ...over };
    let patch: FormRecord = {};
    function Editor() {
        const [draft, update] = useState(() => extractFormState(step));
        const set = (key: string, value: unknown) => update(previous => ({ ...previous, [key]: value }));
        patch = buildPatch(step, draft);
        return full ? <HttpRequestFields mainFlow={mainFlow} draft={draft} set={set} errorSections={new Set(['options', 'advanced'])} />
            : <HttpResponseOptions draft={draft} set={set} />;
    }
    render(<Editor />);
    return { user: userEvent.setup(), saved: () => JSON.parse(JSON.stringify({ ...step, ...patch })) };
}

const select = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const text = (name: string) => screen.getByRole('textbox', { name });
const number = (name: string) => screen.getByRole('spinbutton', { name });

describe('HTTP options', () => {
    it('can preserve and explicitly change the URL encoding of an imported block', async () => {
        const { user, saved } = setup({ encodeUrlValues: true }, true);
        const checkbox = screen.getByRole('checkbox', { name: /Encode each mapped/ });
        expect(saved().encodeUrlValues).toBe(true);
        await user.click(checkbox);
        expect(saved().encodeUrlValues).toBe(false);
    });
    it('sets success ranges only for new actions or when a user opts in', async () => {
        expect(buildStepFromPayload({ kind: 'http_request' })).toMatchObject({ acceptedStatuses: '200-299' });
        const { user, saved } = setup();
        const policy = select('Successful HTTP responses');
        expect(policy.value).toBe('legacy');
        expect(saved()).not.toHaveProperty('acceptedStatuses');
        expect(screen.getByText(/even 401 or 503/)).toBeTruthy();
        await user.selectOptions(policy, 'custom');
        await user.type(text('Accepted status codes'), ',404');
        expect(saved().acceptedStatuses).toBe('200-299,404');
        await user.selectOptions(policy, 'all');
        expect(saved().acceptedStatuses).toBe('all');
    });

    it('only offers new callback delivery on a main-flow POST', () => {
        setup({ method: 'POST' }, true, false);
        expect(screen.queryByRole('checkbox', { name: /Send the next wait/ })).toBeNull();
    });

    it('locks callback delivery to 2xx without changing ordinary POST response controls', async () => {
        const { user, saved } = setup({ method: 'POST', acceptedStatuses: '200-299,409' }, true);
        const callback = screen.getByRole('checkbox', { name: /Send the next wait/ });
        expect(saved().acceptedStatuses).toBe('200-299,409');
        await user.click(callback);
        expect(saved()).toMatchObject({ sendWaitCallback: true, acceptedStatuses: '200-299' });
        const policy = select('Successful HTTP responses');
        expect(policy.value).toBe('200-299');
        expect(policy.disabled).toBe(true);
        expect(screen.queryByRole('option', { name: 'Every status' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Response' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'Retry policy' })).toBeNull();
        const reuse = screen.getByRole('checkbox', { name: /Ask this service only once/ }) as HTMLInputElement;
        expect(reuse.disabled).toBe(true);
        await user.click(callback);
        expect(saved()).not.toHaveProperty('sendWaitCallback');
        expect(select('Response').disabled).toBe(false);
        expect(reuse.disabled).toBe(false);
        await user.selectOptions(select('Successful HTTP responses'), 'all');
        expect(saved().acceptedStatuses).toBe('all');
    });

    it('lets an author remove a saved table cache when callback delivery bypasses it', async () => {
        const { user, saved } = setup({
            method: 'POST', sendWaitCallback: true, acceptedStatuses: '200-299', cacheInto: { datatableId: 'old', maxAgeDays: 30 },
        }, true);
        const cache = screen.getByRole('checkbox', { name: /Remember answers in a table/ }) as HTMLInputElement;
        expect(cache.checked).toBe(true);
        expect(screen.queryByRole('combobox', { name: /Which table/ })).toBeNull();
        await user.click(cache);
        expect(cache.disabled).toBe(true);
        expect(saved()).not.toHaveProperty('cacheInto');
    });

    it('repairs an incompatible saved callback explicitly', async () => {
        const { user, saved } = setup({ method: 'POST', acceptedStatuses: 'all', sendWaitCallback: true }, true);
        expect(saved().acceptedStatuses).toBe('all');
        const apply = screen.getByRole('button', { name: /Apply the required 2xx/ });
        await user.click(apply);
        expect(saved()).toMatchObject({ sendWaitCallback: true, acceptedStatuses: '200-299' });
        expect(screen.queryByRole('button', { name: /Apply the required 2xx/ })).toBeNull();
    });

    it('disables automatic write retries when selecting a response policy', async () => {
        const { user } = setup({ method: 'POST' }, true);
        expect(select('Retry policy').value).toBe('inherit');
        await user.selectOptions(select('Successful HTTP responses'), '200-299');
        expect(screen.queryByRole('combobox', { name: 'Retry policy' })).toBeNull();
        expect(screen.getByText(/Automatic retries are off/)).toBeTruthy();
    });

    it('uses the 2xx policy for newly paged requests and preserves user-selected field paths', async () => {
        const { user, saved } = setup();
        await user.selectOptions(select('Pagination'), 'nextUrl');
        await user.type(text('List field'), 'value');
        await user.type(text('Next URL field'), '@odata.nextLink');
        await user.type(number('Maximum pages'), '5');
        expect(saved().acceptedStatuses).toBe('200-299');
        expect(saved().httpPagination).toEqual({ mode: 'nextUrl', itemsPath: 'value', nextPath: '@odata.nextLink', maxPages: 5 });
        await user.selectOptions(select('Pagination'), 'cursor');
        await user.type(text('Next cursor field'), 'next');
        await user.type(text('Query parameter name'), 'after');
        expect(saved().httpPagination).toEqual({ mode: 'cursor', itemsPath: 'value', nextPath: 'next', parameter: 'after', maxPages: 5 });
    });

    it('allows zero-based offsets, expected sizes and removing pagination', async () => {
        const { user, saved } = setup({ httpPagination: { mode: 'page', parameter: 'offset' } });
        await user.type(number('Starting value'), '0');
        await user.type(number('Increase by'), '100');
        await user.type(number('Expected records per page'), '100');
        expect(saved().httpPagination).toEqual({ mode: 'page', parameter: 'offset', start: 0, increment: 100, pageSize: 100 });
        await user.selectOptions(select('Pagination'), 'off');
        expect(saved()).not.toHaveProperty('httpPagination');
    });

    it.each([{ blockPrivateTargets: false }, { method: 'POST' }, { askOnce: true }, { parseResponse: 'never' }])(
        'blocks incompatible pagination for %j', incompatible => {
            setup(incompatible);
            expect(select('Pagination').disabled).toBe(true);
            expect(screen.getByText(/Pagination requires GET/)).toBeTruthy();
        });
});
