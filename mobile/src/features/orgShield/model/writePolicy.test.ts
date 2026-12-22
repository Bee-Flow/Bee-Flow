import { normaliseDoc } from './fields';
import { policyWrite } from './writePolicy';

const stored = {
    enabled: false,
    revision: 'ab'.repeat(32),
    draftFields: ['dlpMode'],
    capabilities: { web_search_guard: false },
    piiDetectionCategories: ['Email', 'cdt_123abc4567'],
    toolPiiPolicy: {
        internal: { blockCategories: ['Person', 'cdt_123abc4567'], appExemptions: { notes: ['Email'] } },
        external: { blockCategories: ['Email'] },
    },
};

it('sends only the switch and its revision on activation, without echoing defaults or hidden settings', () => {
    expect(policyWrite(stored, { ...normaliseDoc(stored), enabled: true })).toEqual({ revision: stored.revision, enabled: true });
});

it('preserves application exceptions and custom categories on a sparse draft rule change', () => {
    const fields = normaliseDoc(stored);
    fields.toolPiiPolicy.internal.blockCategories = ['Email'];
    expect(policyWrite(stored, fields)).toEqual({
        revision: stored.revision,
        enabled: false,
        toolPiiPolicy: { internal: { blockCategories: ['Email', 'cdt_123abc4567'], appExemptions: { notes: ['Email'] } } },
    });
});

it('leaves a refused revision in the request so it cannot become a legacy edit', () => {
    expect(policyWrite({ ...stored, revision: null }, normaliseDoc(stored))).toEqual({ revision: null, enabled: false });
});

it('isolates notebook failures from the inherited detector policy and never sends the pattern library', () => {
    const data = { ...stored, dlpFailureMode: 'fail_open', patternCollections: [{ id: 'pii', name: 'Internal accounts' }] };
    const fields = normaliseDoc(data);
    expect(fields.piiFailureMode).toBe('fail_open');
    expect(fields.attachmentLargeInputPolicy).toBe('fail_open');
    expect(fields.scope).toEqual({ userInput: true, agentOutput: true });
    fields.dlpFailureMode = 'fail_closed';
    expect(policyWrite(data, fields)).toEqual({ enabled: false, revision: stored.revision, dlpFailureMode: 'fail_closed' });
});

it('preserves custom categories across a change to built-in detection and search rules', () => {
    const data = { ...stored, webSearchGuardPiiCategories: ['cdt_123abc4567'] };
    const fields = normaliseDoc(data);
    fields.piiCategories = ['Person'];
    fields.webSearchGuardPiiCategories.push('Email');
    expect(policyWrite(data, fields)).toEqual({
        enabled: false, revision: stored.revision,
        piiDetectionCategories: ['Person', 'cdt_123abc4567'],
        webSearchGuardPiiCategories: ['cdt_123abc4567', 'Email'],
    });
});

it('only drafts the advanced settings that were touched', () => {
    const fields = normaliseDoc(stored);
    fields.collectionIds = ['billing'];
    fields.action = 'redact';
    fields.scope.agentOutput = false;
    fields.dlpAllowlistedHosts = ['ai.example.org:8080'];
    fields.attachmentLargeInputPolicy = 'fail_closed';
    expect(policyWrite(stored, fields)).toEqual({
        enabled: false, revision: stored.revision, action: 'redact', collectionIds: ['billing'],
        scope: { userInput: true, agentOutput: false }, dlpAllowlistedHosts: ['ai.example.org:8080'],
        attachmentLargeInputPolicy: 'fail_closed',
    });
});
