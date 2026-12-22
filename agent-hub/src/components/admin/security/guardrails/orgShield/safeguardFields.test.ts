import { describe, expect, it } from 'vitest';
import { buildPayload, buildShieldEdit, normaliseDoc } from './orgShieldDoc';
import { collectionsFor, readSafeguards, validModelHostname } from './safeguardFields';

const categories = new Set(['Email']);

describe('safeguard editing', () => {
    it('never sends the pattern library or stale warnings on a legacy write', () => {
        const doc = { enabled: true, collectionIds: ['claims'], dlpFailureMode: 'fail_open',
            patternCollections: [{ id: 'claims', name: 'Claims' }], stalenessWarnings: [{ collectionId: 'claims' }] };
        const fields = normaliseDoc(doc, categories);
        const snapshot = buildPayload(doc, fields);
        const payload = buildShieldEdit(doc, snapshot, buildPayload(doc, { ...fields, monitorIntegrations: true }));
        expect(payload).toMatchObject({ collectionIds: ['claims'], dlpFailureMode: 'fail_open', monitorIntegrations: true });
        expect(payload).not.toHaveProperty('patternCollections');
        expect(payload).not.toHaveProperty('stalenessWarnings');
        expect(payload).not.toHaveProperty('piiFailureMode');
    });

    it('does not send a stale search selection when the target entitlement is absent', () => {
        const doc = { enabled: true, revision: 'r2', capabilities: { web_search_guard: false },
            webSearchGuardPiiCategories: [], toolPiiPolicy: { external: { blockCategories: ['Email'], appExemptions: { demo: ['Email'] } } } };
        const fields = normaliseDoc(doc, categories);
        const snapshot = buildPayload(doc, fields);
        const payload = buildShieldEdit(doc, snapshot, buildPayload(doc, {
            ...fields, monitorIntegrations: true, safeguards: { ...fields.safeguards, webSearchGuardPiiCategories: ['Email'] },
        }));
        expect(payload).toEqual({ enabled: true, revision: 'r2', monitorIntegrations: true });
    });

    it('marks unavailable and stale collections without reading any library definitions', () => {
        const { choices } = collectionsFor({
            patternCollections: [{ id: 'good', name: 'Claims', rules: ['ignored'] }, { id: 'old', name: 'Archive' }],
            stalenessWarnings: [{ collectionId: 'old' }],
        }, ['unlisted', 'old']);
        expect(choices).toEqual([
            { id: 'good', name: 'Claims', invalid: false },
            { id: 'old', name: 'Archive', invalid: true },
            { id: 'unlisted', name: undefined, invalid: true },
        ]);
    });

    it('keeps detector fallback separate from explicit Notebook and upload defaults', () => {
        expect(readSafeguards({ dlpFailureMode: 'fail_open' })).toMatchObject({
            piiFailureMode: 'fail_open', dlpFailureMode: 'fail_open', attachmentLargeInputPolicy: 'fail_open',
            scope: { userInput: true, agentOutput: true },
        });
        expect(readSafeguards({ dlpFailureMode: 'fail_open', piiFailureMode: 'fail_closed' }).piiFailureMode).toBe('fail_closed');
    });

    it('recognises DNS names with valid optional ports, leaving public suffix validation to the server', () => {
        expect(validModelHostname('models.example.net:8443')).toBe(true);
        for (const host of ['models', '*.*.org', 'https://models.example.net', '127.0.0.1', 'models.example.net:65536']) {
            expect(validModelHostname(host)).toBe(false);
        }
    });
});
