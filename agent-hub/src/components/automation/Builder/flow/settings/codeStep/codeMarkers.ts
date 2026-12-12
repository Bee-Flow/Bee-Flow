// Findings as editor markers, and a line jump that works in both editors.

import type { CodeAnalysis } from '@/api/queries/automation/codeStep';

export interface MarkerData {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
    message: string;
    severity: number;
    source: string;
}

/** Monaco's MarkerSeverity values, so this module needs no Monaco import. */
const SEVERITY = { block: 8, warn: 4, info: 2 } as const;

/** One marker per finding (and the syntax error), in the author's words. */
export function markersFor(
    analysis: CodeAnalysis | null | undefined,
    say: (key: string | null, english: string) => string,
): MarkerData[] {
    if (!analysis) return [];
    const out: MarkerData[] = analysis.findings.map(f => ({
        startLineNumber: f.line,
        startColumn: Math.max(1, f.column),
        endLineNumber: f.endLine ?? f.line,
        endColumn: f.endColumn ?? Math.max(1, f.column) + 200,
        message: say(f.messageKey, f.message),
        severity: SEVERITY[f.severity],
        source: 'Bee Flow',
    }));
    if (analysis.syntaxError) {
        const s = analysis.syntaxError;
        out.push({
            startLineNumber: s.line, startColumn: Math.max(1, s.column), endLineNumber: s.line, endColumn: Math.max(1, s.column) + 200,
            message: s.message, severity: SEVERITY.block, source: 'Bee Flow',
        });
    }
    return out;
}

/** Where line `line` starts and ends in `text` (1-based line), for a textarea selection. */
function lineRange(text: string, line: number): { start: number; end: number } {
    const lines = String(text || '').split('\n');
    const target = Math.min(Math.max(1, line), Math.max(1, lines.length));
    let start = 0;
    for (let i = 0; i < target - 1; i++) start += lines[i].length + 1;
    return { start, end: start + (lines[target - 1] || '').length };
}

/** A build's problems of one file as editor markers: the build is the one check of an app's code. */
export function buildMarkersOf(problems: ReadonlyArray<{ line: number; col: number; message: string }>): MarkerData[] {
    return problems.map((p) => {
        const line = Math.max(1, p.line);
        const col = Math.max(1, p.col);
        return { startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: col + 200, message: p.message, severity: SEVERITY.block, source: 'Bee Flow' };
    });
}

/** The styles a copy of a textarea needs to wrap its text at the same places. */
const MIRRORED = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'tabSize', 'textIndent', 'wordSpacing'] as const;

/**
 * Where, in pixels from the top of its text, the character at `offset` of a textarea sits: measured
 * on a hidden copy that wraps the text at the same width and with the same font, so a long line that
 * wraps counts as the rows it takes on screen.
 */
export function textareaOffsetTop(ta: HTMLTextAreaElement, offset: number): number {
    const doc = ta.ownerDocument;
    const style = doc.defaultView?.getComputedStyle(ta);
    const mirror = doc.createElement('div');
    if (style) for (const key of MIRRORED) mirror.style[key] = style[key];
    // The textarea's inner width (its padding in, its border and scroll bar out), padding copied above.
    mirror.style.boxSizing = 'border-box';
    mirror.style.width = `${ta.clientWidth}px`;
    mirror.style.border = '0';
    mirror.style.position = 'absolute';
    mirror.style.visibility = 'hidden';
    mirror.style.whiteSpace = 'pre-wrap';
    mirror.style.overflowWrap = 'break-word';
    mirror.style.top = '0';
    mirror.style.left = '-9999px';
    mirror.textContent = ta.value.slice(0, offset);
    const marker = doc.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    doc.body.appendChild(mirror);
    const top = marker.offsetTop;
    mirror.remove();
    return top;
}

/** Select line `line` of a textarea and scroll it to the middle of the box, wrapped lines counted. */
export function revealTextareaLine(ta: HTMLTextAreaElement, line: number): void {
    const { start, end } = lineRange(ta.value, line);
    ta.focus();
    ta.setSelectionRange(start, end);
    ta.scrollTop = Math.max(0, textareaOffsetTop(ta, start) - ta.clientHeight / 2);
}
