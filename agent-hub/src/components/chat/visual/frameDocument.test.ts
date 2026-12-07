/**
 * The documents a visual frame shows (./frameDocument.ts): the policy meta comes before anything the AI or an MCP
 * server wrote, the bridge is the only script the policy admits, and nothing reaches another host.
 */
import { describe, expect, it } from 'vitest';
import { buildHtmlFrameDoc, buildMcpAppDoc, htmlFrameCsp, mcpAppCsp, randomToken } from './frameDocument';

const STYLE = { theme: 'light' as const, variables: {} };
const CSP_META = '<meta http-equiv="Content-Security-Policy"';

function frameDoc(html: string) {
    return buildHtmlFrameDoc({ html, nonce: 'n0nce', channel: 'ch4nnel', targetOrigin: 'https://chat.example', style: STYLE });
}

describe('the show_visual document', () => {
    it('opens with the policy meta, before any other element', () => {
        const doc = frameDoc('<meta http-equiv="refresh" content="0;url=https://evil.example"><p>hi</p>');
        expect(doc.startsWith(`<!DOCTYPE html><html><head>${CSP_META}`)).toBe(true);
        expect(doc.indexOf(CSP_META)).toBeLessThan(doc.indexOf('<p>hi</p>'));
    });

    it('admits only the nonce-tagged bridge and no network at all', () => {
        const policy = htmlFrameCsp('n0nce');
        expect(policy).toContain("script-src 'nonce-n0nce'");
        expect(policy).toContain("default-src 'none'");
        expect(policy).toContain("connect-src 'none'");
        expect(policy).toContain("form-action 'none'");
        expect(policy).toContain("img-src data:");
        expect(policy).not.toMatch(/https?:/);
        const doc = frameDoc('<p>x</p>');
        expect(doc).toContain('<script nonce="n0nce">');
        expect(doc.match(/<script/g)).toHaveLength(1);
        expect(doc).toContain('"ch4nnel"');
        expect(doc).toContain('"https://chat.example"');
    });

    it('gives every frame its own token', () => {
        const a = randomToken();
        expect(a).toMatch(/^[0-9a-f]{16,}$/);
        expect(randomToken()).not.toBe(a);
    });
});

describe('the MCP App document', () => {
    it('puts the policy right after a doctype', () => {
        const doc = buildMcpAppDoc('  <!DOCTYPE html><html><head><script>1</script>', null);
        expect(doc.indexOf(CSP_META)).toBe('  <!DOCTYPE html>'.length);
        expect(doc.indexOf(CSP_META)).toBeLessThan(doc.indexOf('<script>'));
    });

    it('puts the policy first when there is no doctype', () => {
        expect(buildMcpAppDoc('<div>app</div>', null).startsWith(CSP_META)).toBe(true);
    });

    it('allows no network without the sandbox proxy, and only the declared hosts with it', () => {
        const none = mcpAppCsp(null);
        expect(none).toContain("connect-src 'none'");
        expect(none).not.toContain('https://');
        const granted = mcpAppCsp({ connectDomains: ['https://api.example.com'], resourceDomains: ['https://cdn.example.com'] });
        expect(granted).toContain('connect-src https://api.example.com');
        expect(granted).toContain('https://cdn.example.com');
        expect(granted).not.toContain('*;');
    });

    it('cannot be broken out of by a quote in a declared host', () => {
        const doc = buildMcpAppDoc('<p>x</p>', { connectDomains: ['https://a.example"><script>alert(1)</script>'], resourceDomains: [] });
        expect(doc).not.toContain('"><script>alert(1)');
    });
});
