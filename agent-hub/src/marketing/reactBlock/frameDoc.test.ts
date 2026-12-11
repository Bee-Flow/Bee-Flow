import { describe, it, expect } from 'vitest';
import { REACT_THEME_VARS } from '@shared/cmsReact/compile.mjs';
import { FRAME_HELPER_CLASSES } from '@shared/blockTemplate/frame.mjs';
import { buildReactFrameDoc, buildSealedOuterDoc, frameLang, readSiteTheme, scriptJson, SEALED_FRAME_CSP, SEALED_FRAME_SANDBOX, SEALED_HELPER_CSS, SEALED_OUTER_CSP, themeCss, THEME_VARS } from './frameDoc';

const RUNTIME = '(function(){window.__bfReactMount=function(){};})();';

function doc(over: Partial<Parameters<typeof buildReactFrameDoc>[0]> = {}) {
    return buildReactFrameDoc({
        runtime: RUNTIME,
        compiled: 'module.exports.default = function () { return null; };',
        css: '',
        theme: themeCss(readSiteTheme(null)),
        props: {},
        mode: 'public',
        ...over,
    });
}

describe('buildReactFrameDoc', () => {
    it('holds viewport meta, base target, theme, root, runtime and the mount call in that order', () => {
        const html = doc({ css: '.x{color:red}' });
        const order = [
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<base target="_top">',
            ':root{--bf-primary:',
            '.x{color:red}',
            '<div id="root"></div>',
            RUNTIME,
            '__bfReactMount(function(module,exports,require){',
        ].map((s) => html.indexOf(s));
        expect(order.every((i) => i >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('sets <html lang> from the page language, and only a well-formed tag', () => {
        expect(doc({ lang: 'nl' })).toContain('<!DOCTYPE html><html lang="nl"><head>');
        expect(doc({ lang: 'pt-BR' })).toContain('<html lang="pt-BR">');
        expect(doc({ lang: 'en" onload="x' })).toContain('<!DOCTYPE html><html><head>');
        expect(doc()).toContain('<!DOCTYPE html><html><head>');
        expect(frameLang(42)).toBe('');
    });

    it('opens links in a new tab in the editor preview, never over the editor', () => {
        expect(doc({ mode: 'editor' })).toContain('<base target="_blank">');
        expect(doc({ mode: 'editor' })).toContain('{"mode":"editor"}');
    });

    it('defangs </script in the compiled code and the runtime, and </style in the css', () => {
        const html = doc({
            runtime: 'var a="</script>";',
            compiled: 'var s = "</SCRIPT><img src=x onerror=alert(1)>";',
            css: 'p::after{content:"</style><img src=x onerror=alert(1)>"}',
        });
        expect(html.match(/<\/script>/gi)).toHaveLength(2); // the two closing tags of our own scripts
        expect(html).toContain('"<\\/script><img');
        expect(html.match(/<\/style>/gi)).toHaveLength(2);
    });

    it('escapes < in the props JSON, so a prop value cannot end the script', () => {
        const html = doc({ props: { title: '</script><script>alert(1)</script>', n: 2 } });
        expect(html).toContain('"title":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"');
        expect(scriptJson({ a: '<!--' })).toBe('{"a":"\\u003c!--"}');
        expect(JSON.parse(scriptJson({ a: '<b>' }))).toEqual({ a: '<b>' });
    });

    it('keeps a trailing line comment of the compiled code from swallowing the closing brace', () => {
        expect(doc({ compiled: 'x = 1 // end' })).toContain('x = 1 // end\n},');
    });
});

describe('site theme', () => {
    it('passes exactly the variables the compiler documents', () => {
        expect(THEME_VARS.map(([name]) => name)).toEqual([...REACT_THEME_VARS]);
    });

    it('reads the marketing tokens where the block sits, with a fallback each', () => {
        const el = document.createElement('section');
        el.style.setProperty('--brand-primary', '#123456');
        el.style.setProperty('--radius-base', '4px');
        document.body.appendChild(el);
        const theme = readSiteTheme(el);
        expect(theme['--bf-primary']).toBe('#123456');
        expect(theme['--bf-radius']).toBe('4px');
        expect(theme['--bf-text']).toBe('#0F172A');
        el.remove();
    });

    it('cannot break out of its declaration', () => {
        const css = themeCss({ '--bf-primary': 'red;}</style><script>x()</script>' });
        expect(css).not.toMatch(/[<>]/);
        expect(css.startsWith(':root{--bf-primary:red/stylescriptx()/script;')).toBe(true);
    });
});

describe('buildReactFrameDoc, sealed (App Studio react_block)', () => {
    it('pins the policy and the sandbox: inline code runs, nothing loads or connects', () => {
        expect(SEALED_FRAME_CSP).toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'");
        expect(SEALED_FRAME_CSP).not.toContain('connect-src');
        expect(SEALED_FRAME_CSP).not.toContain('unsafe-eval');
        expect(SEALED_FRAME_SANDBOX).toBe('allow-scripts');
    });

    it('carries the policy as the first element of its head, no <base>, and no data in the document', () => {
        const html = doc({ policy: 'sealed', props: { secret: 'row data' } });
        expect(html.startsWith(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${SEALED_FRAME_CSP}">`)).toBe(true);
        expect(html).not.toContain('<base');
        expect(html).not.toContain('row data');
        expect(html).toContain('<meta http-equiv="x-dns-prefetch-control" content="off">');
        expect(html).toContain(',null,{"mode":"public","sealed":true});</script>');
    });

    it('asks the runtime for the console only when told to, and only in a sealed frame', () => {
        expect(doc({ policy: 'sealed', log: true })).toContain(',null,{"mode":"public","sealed":true,"log":true});</script>');
        expect(doc({ log: true, props: {} })).toContain('{},{"mode":"public"});</script>');
    });

    it('leaves the website frame as it was', () => {
        const html = doc({ props: { title: 'Hi' } });
        expect(html).not.toContain('Content-Security-Policy');
        expect(html).toContain('{"title":"Hi"},{"mode":"public"});</script>');
    });

    it('wraps the component frame in an outer frame that no frame may navigate past', () => {
        expect(SEALED_OUTER_CSP).toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; child-src 'none'; base-uri 'none'; form-action 'none'");
        // The inner document inherits this policy too: images and fonts stay data: only, and nothing connects.
        expect(SEALED_OUTER_CSP).not.toContain('connect-src');
        expect(SEALED_OUTER_CSP).not.toContain('unsafe-eval');
        expect(SEALED_OUTER_CSP).not.toMatch(/(img|font)-src [^;]*(https?:|\*|'self')/);
        const inner = doc({ policy: 'sealed' });
        const outer = buildSealedOuterDoc(inner, 'Sim "1"');
        expect(outer.startsWith(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${SEALED_OUTER_CSP}">`)).toBe(true);
        expect(outer).toContain(`<iframe id="bf-inner" sandbox="${SEALED_FRAME_SANDBOX}" title="Sim &quot;1&quot;" srcdoc="`);
        // The inner document sits in the attribute, escaped: it cannot close it.
        expect(outer).toContain(`srcdoc="&lt;!DOCTYPE html&gt;&lt;html&gt;&lt;head&gt;&lt;meta http-equiv=&quot;Content-Security-Policy&quot;`);
        expect(outer.match(/<script>/g)).toHaveLength(1);
        expect(outer).toContain("(window,document.getElementById('bf-inner'));</script>");
    });

    it('gives a sealed frame the helper classes, weightless, before the block\'s own stylesheet; a website frame none', () => {
        const sealed = doc({ policy: 'sealed', css: '.mine{color:red}' });
        expect(sealed).toContain(SEALED_HELPER_CSS);
        expect(sealed.indexOf(SEALED_HELPER_CSS)).toBeLessThan(sealed.indexOf('.mine{color:red}'));
        expect(doc({ css: '.mine{color:red}' })).not.toContain('.bf-btn');
        for (const name of ['bf-btn', 'bf-btn--primary', 'bf-btn--ghost', 'bf-input', 'bf-card', 'bf-pill', 'bf-muted', 'bf-sr']) expect(SEALED_HELPER_CSS).toContain(`.${name}`);
        expect(SEALED_HELPER_CSS).toContain(':focus-visible');
        expect(SEALED_HELPER_CSS).toContain(':disabled');
        expect(SEALED_HELPER_CSS).toContain('@media (prefers-reduced-motion:reduce)');
    });

    it('builds the helper classes from --bf-* variables only, inside :where(), asking for no address', () => {
        expect(SEALED_HELPER_CSS.length).toBeLessThan(2400);
        expect(SEALED_HELPER_CSS.toLowerCase()).not.toMatch(/url\(|@import|@font-face|expression\(|<\//);
        const vars = SEALED_HELPER_CSS.match(/var\(--[a-z-]+/g) || [];
        expect(vars.length).toBeGreaterThan(0);
        expect(vars.every((v) => v.startsWith('var(--bf-'))).toBe(true);
        // Every rule's selector is weightless: it starts with :where( (inside @media too).
        const selectors = SEALED_HELPER_CSS.replace(/@media[^{]*\{/g, '').split('}').map((r) => r.split('{')[0].trim()).filter(Boolean);
        expect(selectors.every((sel) => sel.startsWith(':where('))).toBe(true);
    });

    it('defines exactly the helper classes the shared frame contract names (FRAME_HELPER_CLASSES)', () => {
        const defined = new Set((SEALED_HELPER_CSS.match(/\.bf-[a-z-]*[a-z]/g) || []).map((c) => c.slice(1)));
        expect([...defined].sort()).toEqual([...FRAME_HELPER_CLASSES].sort());
    });

    it('keeps the sealed policy unchanged with the helper classes in: fonts and images still data: only', () => {
        const html = doc({ policy: 'sealed' });
        expect(html.startsWith(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${SEALED_FRAME_CSP}">`)).toBe(true);
        expect(SEALED_FRAME_CSP).toContain("font-src data:;");
        expect(SEALED_FRAME_CSP).toContain("img-src data:;");
    });
});
