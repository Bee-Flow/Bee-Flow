import renderInlineMarkdown from '../markdownInline';
import { SIZE_FONT } from '../styleResolver.constants';
import { resolveColor } from '../styleResolver/text';
import type { NodeProps } from './appNode.types';

/** App Studio runtime — 'text'. Spec: server/appStudio/componentSpecs.js. */

export default function AppText({ node }: NodeProps<{ text?: string; muted?: boolean }>) {
    const { text = '', muted = false } = node.props || {};
    const knobs = node.style as { size?: string; color?: string } | undefined;
    // The size and colour knobs land on the grid cell around this paragraph (styleResolver/text.ts). The
    // paragraph's own text-sm is a rem size that would beat the cell's em size, so a node with a size lets the
    // cell decide; a node without one keeps the 14px it always had. `muted` is the fallback colour, not an override.
    const sized = !!SIZE_FONT[knobs?.size ?? ''];
    const coloured = resolveColor(knobs?.color) != null;
    return (
        <p
            className={`${sized ? '' : 'text-sm '}leading-relaxed break-words bfa-text__root`}
            style={muted && !coloured ? { color: 'var(--text-secondary)' } : undefined}
        >
            {renderInlineMarkdown(text)}
        </p>
    );
}
