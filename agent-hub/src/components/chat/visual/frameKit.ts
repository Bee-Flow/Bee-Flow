/**
 * The look a frame gets from the chat: Bee Flow's theme tokens under the MCP Apps style variable names
 * (`--color-background-primary`, `--color-text-primary`, `--font-sans`, ...), read from the page when the frame is
 * drawn, and a small kit of classes the AI may use in show_visual (bf-card, bf-grid, ...). Nothing is loaded: the
 * frame gets the values as text, and fonts fall back to what the device has.
 */

/** MCP Apps variable name -> the Bee Flow token it reads (agent-hub's --ui-* custom properties). */
const MCP_APP_TOKENS = {
    '--color-background-primary': '--ui-bg-surface',
    '--color-background-secondary': '--ui-bg-subtle',
    '--color-background-tertiary': '--ui-bg-app',
    '--color-background-info': '--ui-info-soft',
    '--color-background-danger': '--ui-danger-soft',
    '--color-background-success': '--ui-success-soft',
    '--color-background-warning': '--ui-warning-soft',
    '--color-text-primary': '--ui-text',
    '--color-text-secondary': '--ui-text-muted',
    '--color-text-tertiary': '--ui-text-subtle',
    '--color-text-info': '--ui-info',
    '--color-text-danger': '--ui-danger',
    '--color-text-success': '--ui-success',
    '--color-text-warning': '--ui-warning',
    '--color-border-primary': '--ui-border',
    '--color-border-secondary': '--ui-border-strong',
    '--color-ring-primary': '--ui-focus',
    '--border-radius-sm': '--ui-radius-sm',
    '--border-radius-md': '--ui-radius-lg',
    '--border-radius-lg': '--ui-radius-xl',
};

const HTML_VISUAL_TOKENS = {
    ...MCP_APP_TOKENS,
    '--color-accent': '--ui-accent',
    '--color-on-accent': '--ui-on-primary',
};

type FrameTheme = 'light' | 'dark';

export interface HostStyle {
    theme: FrameTheme;
    /** The frame's style variables with the page's current values. */
    variables: Record<string, string>;
}

/** A CSS value as it may appear inside a <style> element of the frame: no characters that end a rule or the element. */
function safeCssValue(value: string): string | null {
    const v = value.trim();
    if (!v || v.length > 300) return null;
    for (const bad of ['<', '>', ';', '{', '}', '\\', '@', 'url(']) if (v.toLowerCase().includes(bad)) return null;
    return v;
}

function themeOf(root: HTMLElement): FrameTheme {
    const scheme = getComputedStyle(root).colorScheme || '';
    if (scheme.includes('dark') && !scheme.includes('light')) return 'dark';
    if (root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark') return 'dark';
    return 'light';
}

function readFrameStyle(doc: Document, tokens: Readonly<Record<string, string>>): HostStyle {
    const root = doc.documentElement;
    const computed = getComputedStyle(root);
    const variables: Record<string, string> = {};
    for (const [name, token] of Object.entries(tokens)) {
        const value = safeCssValue(computed.getPropertyValue(token));
        if (value) variables[name] = value;
    }
    const font = safeCssValue(getComputedStyle(doc.body ?? root).fontFamily || '');
    variables['--font-sans'] = font ?? 'system-ui, sans-serif';
    variables['--font-mono'] = 'ui-monospace, SFMono-Regular, Menlo, monospace';
    return { theme: themeOf(root), variables };
}

/** Chat styles for a Bee Flow HTML visual. */
export function readHostStyle(doc: Document = document): HostStyle {
    return readFrameStyle(doc, HTML_VISUAL_TOKENS);
}

/** MCP Apps SDKs validate the names of variables in the initialization result. */
export function readMcpAppStyle(doc: Document = document): HostStyle {
    return readFrameStyle(doc, MCP_APP_TOKENS);
}

/** `:root { ... }` with the variables, for the head of a show_visual frame. */
export function variablesCss(style: HostStyle): string {
    const lines = Object.entries(style.variables).map(([k, v]) => `${k}:${v};`);
    return `:root{color-scheme:${style.theme};${lines.join('')}}`;
}

/** The frame kit: plain defaults and the bf-* classes the show_visual description names. */
export const FRAME_KIT_CSS = [
    '*,*::before,*::after{box-sizing:border-box}',
    'html,body{margin:0;padding:0;background:transparent}',
    'body{font-family:var(--font-sans);font-size:14px;line-height:1.5;color:var(--color-text-primary,#1f2328);overflow-wrap:anywhere}',
    'h1,h2,h3,h4{margin:0 0 .4em;line-height:1.2;font-weight:600}h1{font-size:1.6em}h2{font-size:1.3em}h3{font-size:1.1em}',
    'p{margin:0 0 .6em}img,svg{max-width:100%;height:auto}a{color:var(--color-accent,#2563eb)}',
    'table{border-collapse:collapse;width:100%}th,td{padding:.35em .6em;border-bottom:1px solid var(--color-border-primary,#e5e7eb);text-align:start}',
    'th{font-weight:600;color:var(--color-text-secondary,#57606a);font-size:.85em}',
    '.bf-card{border:1px solid var(--color-border-primary,#e5e7eb);border-radius:var(--border-radius-md,10px);padding:12px 14px;background:var(--color-background-primary,transparent)}',
    '.bf-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}',
    '.bf-row{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.bf-stack{display:flex;flex-direction:column;gap:8px}',
    '.bf-label{font-size:.8em;color:var(--color-text-secondary,#57606a)}.bf-muted{color:var(--color-text-secondary,#57606a)}',
    '.bf-figure{font-size:1.9em;font-weight:600;line-height:1.1}',
    '.bf-badge{display:inline-block;border:1px solid var(--color-border-secondary,#d0d7de);border-radius:999px;padding:0 .6em;font-size:.8em}',
    '.bf-positive{color:var(--color-text-success,#1a7f37)}.bf-negative{color:var(--color-text-danger,#cf222e)}',
    '.bf-btn{font:inherit;cursor:pointer;border:1px solid var(--color-border-secondary,#d0d7de);border-radius:var(--border-radius-sm,6px);padding:.35em .9em;background:transparent;color:inherit}',
    '.bf-btn-primary{background:var(--color-accent,#2563eb);border-color:var(--color-accent,#2563eb);color:var(--color-on-accent,#fff)}',
    'button:focus-visible,a:focus-visible{outline:2px solid var(--color-ring-primary,#2563eb);outline-offset:2px}',
    '@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}',
].join('\n');
