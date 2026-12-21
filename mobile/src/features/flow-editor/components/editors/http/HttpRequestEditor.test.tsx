/**
 * The HTTP request, datatable and code editors on screen: a write method
 * grows a Body and a caution on the reuse tick, allowing private targets
 * refuses it; a credential is picked by name; a datatable write that changes
 * rows asks for a condition; a code step reads back what it reaches and
 * leads with the server's refusal where there is one.
 */

import { fireEvent, screen } from '@testing-library/react-native';

import { api } from '@/core/api/client';
import type { FlowCatalog } from '@/features/flow-editor/api';
import type { FlowNode } from '@/features/flow-editor/bindings';

import { renderEditor } from '../testing';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const get = api.get as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    get.mockImplementation(async (url: string) =>
        url === '/api/integrations/connections' ? { connections: [{ id: 'c1', label: 'Stripe', kind: 'bearer', access: 'own' }] } : [],
    );
});

const catalog = (extra: Partial<FlowCatalog> = {}) =>
    ({
        datatables: [{ id: 't1', name: 'Leads', canWrite: true, scope: 'personal', columns: [{ key: 'email', name: 'Email', type: 'text' }] }],
        datatableOps: [
            { op: 'find_rows', label: 'Find rows', blurb: '', writes: false },
            { op: 'delete_rows', label: 'Delete rows', blurb: '', writes: true },
        ],
        flags: { code: true, codeReason: null, automations: true },
        ...extra,
    }) as unknown as FlowCatalog;

describe('HttpRequestEditor', () => {
    const step = { id: 'h1', type: 'http_request', label: 'Call', icon: 'Globe', url: '', method: 'GET', headers: {}, timeoutMs: 10_000 } as unknown as FlowNode;

    it('grows a body for a write method and cautions the reuse tick', async () => {
        const h = await renderEditor(step, { catalog: catalog() });
        expect(screen.queryByTestId('http-body')).toBeNull();
        await fireEvent.press(await screen.findByTestId('http-method-select'));
        await fireEvent.press(screen.getByTestId('http-method-option-POST'));
        await fireEvent.press(screen.getByRole('button', { name: 'Body' }));
        expect(screen.getByTestId('http-body')).toBeTruthy();
        // JSON and the address are read by a machine: no capitals, no autocorrect.
        expect(screen.getByTestId('http-body-input').props).toMatchObject({ autoCapitalize: 'none', autoCorrect: false });
        expect(screen.getByTestId('http-url-input').props).toMatchObject({ autoCapitalize: 'none', keyboardType: 'url' });
        // The examples read as the pills do, never as {{…}}.
        expect(screen.getByPlaceholderText('{"key": "‹Trigger ▸ Value›"}')).toBeTruthy();
        expect(screen.getByText(/e\.g\. https:\/\/api\.example\.com\/users\/‹Trigger ▸ Id›\./)).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));
        expect(screen.getAllByText('A POST is not promised to be a look-up — if this call creates or changes something, reusing the answer skips it.').length).toBeGreaterThan(0);
        expect(h.patch()).toMatchObject({ method: 'POST' });
    });

    it('refuses both reuse ticks while private targets are allowed', async () => {
        await renderEditor({ ...step, blockPrivateTargets: false } as unknown as FlowNode, { catalog: catalog() });
        await fireEvent.press(await screen.findByRole('button', { name: 'Advanced' }));
        expect(screen.getByText('Not while private targets are allowed.')).toBeTruthy();
        expect(screen.getByText('Nothing is kept while private targets are allowed.')).toBeTruthy();
    });

    it('signs in with a credential picked by name, and adds a header', async () => {
        const h = await renderEditor(step, { catalog: catalog() });
        await fireEvent.press(await screen.findByRole('button', { name: 'Authentication' }));
        await fireEvent.press(await screen.findByTestId('http-credential-select'));
        await fireEvent.press(await screen.findByTestId('http-credential-option-c1'));
        await fireEvent.press(screen.getByRole('button', { name: 'Headers' }));
        await fireEvent.press(screen.getByTestId('http-header-add'));
        expect(h.patch()).toMatchObject({ auth: { connectionId: 'c1' }, headers: { Header: '' } });
    });
});

describe('HTTP options', () => {
    const read = { id: 'h1', type: 'http_request', method: 'GET', url: 'https://service.test/start' };
    const post = { ...read, method: 'POST' };
    const choose = async (id: string, value: string) => {
        await fireEvent.press(await screen.findByTestId(id + '-select'));
        await fireEvent.press(screen.getByTestId(id + '-option-' + value));
    };
    const options = async () => fireEvent.press(await screen.findByRole('button', { name: 'Options' }));

    it('keeps the existing all-status default until the author chooses a policy', async () => {
        const h = await renderEditor(read);
        await options();
        expect(screen.getByText('Every status (existing behavior)')).toBeTruthy();
        expect(h.patch()).not.toHaveProperty('acceptedStatuses');
        await choose('http-policy', 'custom');
        const codes = screen.getByTestId('http-statuses');
        expect(codes.props).toMatchObject({ value: '200-299', maxLength: 200 });
        await fireEvent.changeText(codes, '600');
        expect(screen.getByText(/Use codes from 100 to 599/)).toBeTruthy();
        await fireEvent.changeText(codes, '200-299,404');
        await fireEvent.press(screen.getByTestId('http-encode'));
        expect(h.patch()).toMatchObject({ acceptedStatuses: '200-299,404', encodeUrlValues: true });
        await choose('http-policy', 'all');
        expect(screen.queryByTestId('http-statuses')).toBeNull();
        expect(h.patch()).toMatchObject({ acceptedStatuses: 'all' });
    });

    it('enables a 2xx callback without exposing retry, parsing or cache controls', async () => {
        const wait = { id: 'wait', type: 'wait', waitMode: 'callback' };
        const definition = { steps: [post, wait], edges: [{ from: post.id, to: 'wait' }, { from: post.id, to: 'err', label: 'on_error' }] };
        const h = await renderEditor({ ...post, acceptedStatuses: '200-299,409' }, { definition });
        await fireEvent.press(await screen.findByTestId('http-send-callback'));
        expect(h.patch()).toMatchObject({ acceptedStatuses: '200-299', sendWaitCallback: true });
        expect(screen.queryByText(/Use a fixed HTTPS POST in the main flow/)).toBeNull();
        await options();
        expect(screen.getByTestId('http-policy-select').props.accessibilityState.disabled).toBe(true);
        expect(screen.queryByTestId('http-parse-select')).toBeNull();
        await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));
        expect(screen.getByText(/Automatic retries are off/)).toBeTruthy();
        const reuse = () => screen.getByRole('switch', { name: 'Ask this service only once per run' });
        expect(reuse().props.accessibilityState.disabled).toBe(true);
        await fireEvent.press(screen.getByTestId('http-send-callback'));
        expect(reuse().props.accessibilityState.disabled).toBe(false);
        expect(screen.getByTestId('http-parse-select')).toBeTruthy();
        expect(h.patch()).not.toHaveProperty('sendWaitCallback');
    });

    it('repairs incompatible saved callbacks explicitly and allows stale cache settings to be removed', async () => {
        const h = await renderEditor({ ...post, sendWaitCallback: true, acceptedStatuses: 'all', cacheInto: { datatableId: 'old' } });
        expect(await screen.findByText(/Use a fixed HTTPS POST in the main flow/)).toBeTruthy();
        expect(h.patch()).not.toHaveProperty('acceptedStatuses');
        await fireEvent.press(screen.getByTestId('http-apply-policy'));
        expect(h.patch().acceptedStatuses).toBe('200-299');
        expect(screen.queryByText('Which table')).toBeNull();
        await fireEvent.press(screen.getByTestId('http-cache-into'));
        expect(h.patch()).toHaveProperty('cacheInto', undefined);
        expect(screen.getByTestId('http-cache-into').props.accessibilityState.disabled).toBe(true);
    });

    it('configures next links, cursors and zero-based offsets without stale fields', async () => {
        const h = await renderEditor(read);
        await options();
        await choose('http-pagination', 'nextUrl');
        await fireEvent.changeText(screen.getByTestId('http-items-path'), 'value');
        await fireEvent.changeText(screen.getByTestId('http-next-path'), '@odata.nextLink');
        await fireEvent.changeText(screen.getByTestId('http-max-pages-input'), '5');
        expect(h.patch().acceptedStatuses).toBe('200-299');
        expect(h.patch().httpPagination).toStrictEqual({ mode: 'nextUrl', itemsPath: 'value', nextPath: '@odata.nextLink', maxPages: 5 });
        expect(screen.getByTestId('http-block-private').props.accessibilityState.disabled).toBe(true);
        await choose('http-pagination', 'cursor');
        await fireEvent.changeText(screen.getByTestId('http-next-path'), 'next');
        await fireEvent.changeText(screen.getByTestId('http-parameter'), 'after');
        expect(h.patch().httpPagination).toStrictEqual({ mode: 'cursor', itemsPath: 'value', nextPath: 'next', parameter: 'after', maxPages: 5 });
        await choose('http-pagination', 'page');
        await fireEvent.changeText(screen.getByTestId('http-parameter'), 'offset');
        await fireEvent.changeText(screen.getByTestId('http-start-input'), '0');
        await fireEvent.changeText(screen.getByTestId('http-increment-input'), '25');
        await fireEvent.changeText(screen.getByTestId('http-page-size-input'), '25');
        expect(h.patch().httpPagination).toStrictEqual({ mode: 'page', itemsPath: 'value', parameter: 'offset', maxPages: 5, start: 0, increment: 25, pageSize: 25 });
        await choose('http-pagination', 'off');
        expect(h.patch()).not.toHaveProperty('httpPagination');
    });

    it('keeps the query page size separate from the pagination stop condition', async () => {
        const httpPagination = { mode: 'page', parameter: 'page', pageSize: 10 };
        const h = await renderEditor({ ...read, httpPagination });
        await fireEvent.press(await screen.findByRole('button', { name: 'Query parameters' }));
        await fireEvent.press(screen.getByTestId('http-send-query'));
        await fireEvent.press(screen.getByTestId('http-query-add'));
        await fireEvent.changeText(screen.getByTestId('http-query-key-0-input'), 'limit');
        await fireEvent.changeText(screen.getByTestId('http-query-value-0-input'), '10');
        expect(h.patch().query).toEqual({ mode: 'fields', items: [{ key: 'limit', value: '10' }] });
        expect(h.patch()).not.toHaveProperty('httpPagination');
        expect(h.patch()).not.toHaveProperty('acceptedStatuses');
    });

    it('retains the array format and explains malformed JSON parameters', async () => {
        const h = await renderEditor({ ...read, query: { mode: 'fields', arrayFormat: 'repeat', items: [] } });
        await choose('http-query-mode', 'json');
        const input = screen.getByTestId('http-query-json-input');
        await fireEvent.changeText(input, '[]');
        expect(screen.getByText(/The parameters must be a JSON object/)).toBeTruthy();
        await fireEvent.changeText(input, '{"limit":30}');
        expect(screen.queryByText(/The parameters must be a JSON object/)).toBeNull();
        expect(h.patch().query).toEqual({ mode: 'json', json: '{"limit":30}', arrayFormat: 'repeat' });
    });

    it('leaves incompatible saved pagination removable and blocks re-enabling it', async () => {
        const h = await renderEditor({ ...read, parseResponse: 'never', httpPagination: { mode: 'page', parameter: 'offset' } });
        await options();
        expect(screen.getByText(/Pagination requires GET/)).toBeTruthy();
        await choose('http-pagination', 'off');
        expect(h.patch()).toHaveProperty('httpPagination', undefined);
        expect(screen.getByTestId('http-pagination-select').props.accessibilityState.disabled).toBe(true);
    });

    it('reflects the first-response policy for a read held in a parallel group', async () => {
        const group = { id: 'p', type: 'parallel', joinMode: 'firstSuccess', branches: [[read], [{ ...read, id: 'h2' }]] };
        const h = await renderEditor(read, { stepAddress: 'p/h1', definition: { steps: [group], edges: [] } });
        await options();
        expect(screen.getByText('Only 2xx responses')).toBeTruthy();
        expect(screen.getByText(/Each endpoint gets one attempt/)).toBeTruthy();
        expect(h.patch()).not.toHaveProperty('acceptedStatuses');
        expect(screen.getByTestId('http-pagination-select').props.accessibilityState.disabled).toBe(true);
    });
});

describe('DatatableEditor', () => {
    it('asks for a condition before a write that changes rows', async () => {
        const h = await renderEditor({ id: 'd1', type: 'datatable', label: 'Leads', icon: 'Table', datatableId: 't1', op: 'find_rows', where: [] } as unknown as FlowNode, { catalog: catalog() });
        await fireEvent.press(await screen.findByTestId('datatable-op-select'));
        await fireEvent.press(screen.getByTestId('datatable-op-option-delete_rows'));
        await fireEvent.press(screen.getByRole('button', { name: 'Which rows (required)' }));
        expect(screen.getByText('Add at least one condition. Without one this would change every row in the table.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('datatable-where-add'));
        await fireEvent.press(screen.getByText('email'));
        expect(h.patch()).toMatchObject({ op: 'delete_rows', where: [{ field: 'email', op: 'eq', value: '' }] });
    });

    it('says how to get a table when there is none', async () => {
        await renderEditor({ id: 'd2', type: 'datatable', label: 'T', op: 'find_rows' } as unknown as FlowNode, { catalog: catalog({ datatables: [] }) });
        expect(await screen.findByText(/No datatables yet\. You can make one yourself/)).toBeTruthy();
    });
});

describe('CodeEditor', () => {
    const step = { id: 'c1', type: 'code', label: 'Sum', icon: 'Code', code: 'const r = await ctx.http("https://x"); return inputs.total;', inputs: {} } as unknown as FlowNode;

    it('reads back what the code reaches, and saves an edit', async () => {
        const h = await renderEditor(step, { catalog: catalog() });
        expect(await screen.findByText('Reads these step inputs: total.')).toBeTruthy();
        expect(screen.getByText(/^The web, over ctx\.http\(\)/)).toBeTruthy();
        await fireEvent.changeText(screen.getByTestId('code-source'), 'return 1');
        expect(screen.getByText('Reads no step inputs.')).toBeTruthy();
        expect(h.patch()).toEqual({ code: 'return 1' });
    });

    it('leads with the server’s reason when a code step would be refused', async () => {
        await renderEditor(step, { catalog: catalog({ flags: { code: false, codeReason: 'runtime', automations: true } }) });
        expect(await screen.findByText('This server was installed without the code sandbox, so a code step could not run here.')).toBeTruthy();
    });
});
