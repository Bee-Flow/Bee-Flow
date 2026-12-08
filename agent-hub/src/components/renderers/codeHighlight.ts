/**
 * Syntax highlighting for the code blocks in chat answers.
 *
 * Each grammar is registered once, under its own name; the short names
 * (`py`, `ts`, `tsx`, `html`, `sh`, …) are aliases the grammars bring
 * themselves, plus the two they do not (`shell`, `c`). Registering a grammar a
 * second time under an alias made it a separate language, and auto-detection
 * runs every registered language over the text: twice the work for nothing.
 * The phone registers the same names (mobile/src/shared/markdown/renderers/code/
 * languages.ts; code.test.ts there holds it to this file).
 */
import { useState } from 'react';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import yaml from 'highlight.js/lib/languages/yaml';
import java from 'highlight.js/lib/languages/java';
import csharp from 'highlight.js/lib/languages/csharp';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import ruby from 'highlight.js/lib/languages/ruby';
import php from 'highlight.js/lib/languages/php';
import markdown from 'highlight.js/lib/languages/markdown';

hljs.registerLanguage('python', python);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('json', json);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('java', java);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('php', php);
hljs.registerLanguage('markdown', markdown);
hljs.registerAliases(['shell'], { languageName: 'bash' });
hljs.registerAliases(['c'], { languageName: 'cpp' });

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };

export function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** Whether a fence's language has a grammar here. */
export function isKnownLanguage(language: string): boolean {
    return !!language && !!hljs.getLanguage(language);
}

/** hljs's HTML for the text: its own grammar when known, else a guess; escaped plain text if hljs fails. */
export function highlightCode(text: string, language: string): string {
    try {
        return isKnownLanguage(language)
            ? hljs.highlight(text, { language }).value
            : hljs.highlightAuto(text).value;
    } catch {
        return escapeHtml(text);
    }
}

interface Highlighted { text: string; language: string; html: string }

/**
 * The block's HTML, coloured as far as it is stable.
 *
 * While the answer streams, the complete lines are highlighted and the line
 * still being written follows as plain text. The colours of a written line
 * never go away when the next chunk arrives: the earlier result is reused as
 * long as the text still starts with it, and the newly completed lines are
 * highlighted in the same render, so there is no plain frame in between. A
 * block without a known language is only guessed at once it is complete
 * (auto-detection runs every grammar). When the answer completes, the whole
 * block is highlighted once more.
 */
export function useStreamingHighlight(code: string, language: string, live: boolean): string {
    const [done, setDone] = useState<Highlighted | null>(null);
    const target = live ? code.slice(0, Math.max(0, code.lastIndexOf('\n'))) : code;
    const wanted = target !== '' && (!live || isKnownLanguage(language));
    if (wanted && (done === null || done.text !== target || done.language !== language)) {
        // Derived from the props, in render (React's "adjust state when a prop
        // changes"): React re-renders before painting, so no stale frame shows.
        setDone({ text: target, language, html: highlightCode(target, language) });
    }
    if (done && done.language === language && code.startsWith(done.text)) {
        return done.html + escapeHtml(code.slice(done.text.length));
    }
    return escapeHtml(code);
}
