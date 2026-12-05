// GENERATED from agent-hub/src/components/automation/Builder/flow/templateWords.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * A template string as a card subtitle names its references. Kept apart from
 * displayHelpers.ts so the phone's mirrored copy reads it with a few light
 * imports.
 */
import { humanizeFieldTail } from '@/features/flow-editor/model/displayHelpers';
import { parseRefTokens, resolveChipLabel } from '@/features/flow-editor/bindings/refTokens';

/**
 * A TEMPLATE string (`Hello {{steps.code_1.output.result.text}}`) as the card
 * subtitle shows it: each reference the way the panel's chip names it, "Code ▸
 * Text", and nothing else rewritten. References that sit back to back (an old
 * drop that glued them) are separated with " · " so they read as a list
 * instead of one word. `humanizeExpression` is for bare expressions: run over
 * a template it left `{{‹Code›.result.text}}{{‹Code›.result.number}}` behind.
 *
 * Display-only; the stored string is never touched.
 *
 * @param {string|null|undefined} text
 * @param {Map<string, string>|null} [stepLabelById]
 * @returns {string}
 */
export function humanizeTemplate(text: string | undefined, stepLabelById: (Map<string, string> | null) | undefined = null) {
    if (!text || typeof text !== 'string') return '';
    const tokens = parseRefTokens(text, { mode: 'fixed' });
    if (!tokens.some(t => t.type === 'ref')) return text;
    let out = '';
    let prevRef = false;
    tokens.forEach((tok, i) => {
        if (tok.type === 'literal') {
            // Only whitespace between two references is a separator, not prose.
            const between = prevRef && tokens[i + 1]?.type === 'ref' && !tok.text.trim();
            out += between ? ' · ' : tok.text;
            prevRef = false;
            return;
        }
        const { name, suffix } = resolveChipLabel(tok, stepLabelById);
        const tail = suffix ? humanizeFieldTail(suffix) : '';
        out += `${prevRef ? ' · ' : ''}${tail ? `${name} ▸ ${tail}` : name}`;
        prevRef = true;
    });
    return out;
}
