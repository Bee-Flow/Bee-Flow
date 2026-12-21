import { describe, expect, it } from 'vitest';
import { buildBlock, httpsBase, MAX_SPEC_BYTES, readSpec } from './openApi';

const endpoint = 'https://inventory.example.test/v2';
const param = { in: 'path', name: 'order-id', schema: { type: 'integer' } };
const simple = { responses: { 200: { description: 'OK' } } };
const spec = (paths: object, extra: object = {}) => JSON.stringify({ openapi: '3.1.1', paths, servers: [{ url: endpoint }], ...extra });

describe('OpenAPI to building blocks', () => {
    it('combines path and operation declarations, handles local references and builds a typed contract', () => {
        const preview = readSpec(spec({ '/orders/{order-id}': {
            parameters: [{ $ref: '#/components/parameters/id' }, { in: 'query', name: 'sendReceipt', schema: { type: 'string' } }],
            patch: {
                parameters: [{ in: 'query', name: 'sendReceipt', schema: { type: 'boolean', default: true } }],
                requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/order' } } } },
            },
        } }, { components: { parameters: { id: param }, schemas: { order: { type: 'object' } } } }));
        expect(preview?.base).toBe(endpoint);
        const block = buildBlock(preview!.operations[0], endpoint);
        expect(block.definition.trigger.params).toEqual([
            { name: 'path_order_id', type: 'number', required: true },
            { name: 'query_sendReceipt', type: 'boolean', required: false },
            { name: 'body', type: 'object', required: true },
        ]);
        expect(block.definition.steps[0]).toMatchObject({
            method: 'PATCH', url: endpoint + '/orders/{{trigger.output.path_order_id}}', encodeUrlValues: true,
            blockPrivateTargets: true, acceptedStatuses: '200-299', body: '{{trigger.output.body}}',
            query: { items: [{ key: 'sendReceipt', value: '{{trigger.output.query_sendReceipt}}' }] },
        });
        expect(block.definition.steps[1]).toMatchObject({
            type: 'layer_output', fields: { data: { kind: 'ref', path: 'steps.request.output.data' } },
        });
    });

    it('takes Swagger hosts and base paths but excludes credentials, descriptions, examples and defaults', () => {
        const doc = {
            swagger: '2.0', host: 'inventory.example.test', basePath: '/v2', security: [{ apiKey: [] }],
            paths: { '/orders': { get: {
                operationId: 'private value', description: 'private value',
                parameters: [{ in: 'query', name: 'q', type: 'string', example: 'private value', default: 'private value' }],
            } } },
            securityDefinitions: { apiKey: { in: 'header', name: 'private value' } },
        };
        const preview = readSpec(JSON.stringify(doc))!;
        expect(preview.base).toBe(endpoint);
        expect(preview.operations[0].needsAuth).toBe(true);
        expect(JSON.stringify(preview)).not.toContain('private value');
        expect(buildBlock(preview.operations[0], endpoint).definition.steps[0]).not.toHaveProperty('auth');
    });

    it('surfaces unsupported operations and rejects invalid paths or unsafe request shapes as a whole', () => {
        const preview = readSpec(spec({
            '/valid': { get: simple, options: simple },
            '/missing/{id}': { get: simple }, '/{{trigger.output.id}}': { patch: simple },
            '/x?a=b': { get: simple }, '//other.host/test': { get: simple }, '/x/../y': { get: simple },
            '/binary': { post: { requestBody: { content: { 'multipart/form-data': {} } } } },
            '/auth': { get: { parameters: [{ name: 'apiKey', in: 'query', schema: { type: 'string' } }] } },
            '/custom': { get: { parameters: [{ name: 's', in: 'header', schema: { type: 'string' } }] } },
            '/external': { $ref: 'https://other.invalid/spec' },
            '/cyclic': { get: { parameters: [{ $ref: '#/components/parameters/id' }] } },
        }, { components: { parameters: { id: { $ref: '#/components/parameters/id' } } } }))!;
        expect(preview.operations.map(o => o.path)).toEqual(['/valid']);
        expect(preview.skipped).toBe(11);
    });

    it('rejects credentials, variables, relative paths and unreviewed host forms', () => {
        expect(httpsBase('HTTPS://A.example:8443/v2/')).toBe('https://a.example:8443/v2');
        for (const address of ['https://a.example:1:2', 'https://a.example:', 'https://a.example:100000', 'https://a..example', 'https://a.example\\other', 'https://localhost', 'https://127.0.0.1', 'https://user@a.example', 'https://{region}.example', endpoint + '/..', endpoint + '?key=1', endpoint + '/%2f', 'http://a.example']) {
            expect(httpsBase(address)).toBe('');
        }
        expect(readSpec(spec({ '/x': { get: simple } }, { openapi: '4.0.0' }))).toBeNull();
        expect(readSpec(' '.repeat(MAX_SPEC_BYTES) + '{}')).toBeNull();
        expect(readSpec(spec({}))).toBeNull();
    });
});
