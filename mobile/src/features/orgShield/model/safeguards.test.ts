import { normaliseDoc } from './fields';
import { safeguardReview } from './safeguardReview';
import { collectionsFor, namedChoices, validHostname } from './safeguards';
import { readShieldDoc } from '../api/readers';

it('keeps stale choices removable without returning pattern definitions or samples', () => {
    const raw = [{ id: 'pii', name: 'Customer numbers', pattern: 'test-pattern', sample: 'example' }];
    const doc = readShieldDoc({ enabled: true, patternCollections: raw, stalenessWarnings: [{ collectionId: 'pii', reason: 'rule_invalid' }] })!;
    expect(namedChoices(raw)).toEqual([{ id: 'pii', name: 'Customer numbers' }]);
    expect(collectionsFor(doc, ['gone', 'pii'])).toEqual([
        { id: 'pii', name: 'Customer numbers', invalid: true },
        { id: 'gone', name: undefined, invalid: true },
    ]);
});

it('catches non-host input before the server checks public and shared suffixes', () => {
    expect(validHostname('models.example.org:8443')).toBe(true);
    for (const bad of ['org', 'localhost', 'a.org:0', 'a.org:65536', '*.org', '12.3.4.5', 'https://a.org', 'a.org/path', 'a.org:443:1']) {
        expect(validHostname(bad)).toBe(false);
    }
});

it('reviews the actual saved draft when activating without showing patterns, samples or hostnames', () => {
    const raw = {
        revision: 'ab'.repeat(32), enabled: false, draftFields: ['scope', 'dlpFailureMode', 'dlpAllowlistedHosts'],
        dlpFailureMode: 'fail_open', scope: { agentOutput: false }, dlpAllowlistedHosts: ['private.example.org'],
    };
    const f = { ...normaliseDoc(raw), enabled: true };
    const notes = safeguardReview(raw, f, (_key, fallback) => fallback ?? '').join(' ');
    expect(notes).toContain('Automation output');
    expect(notes).toContain('Notebook AI');
    expect(notes).toContain('their subdomains');
    expect(notes).not.toContain('private.example.org');
});
