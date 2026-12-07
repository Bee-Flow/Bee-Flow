/**
 * What every A2UI node carries besides its own properties: `@accessibility` as ARIA attributes, and `weight` (its
 * share of a Row or Column) as a flex class.
 */
import type { A2uiComponent } from '@shared/a2ui/index.mjs';
import { evalBool, evalText, type A2uiEnv, type NodeAt } from './renderEnv';

export interface NodeAria {
    'aria-label'?: string;
    'aria-description'?: string;
    'aria-live'?: 'off' | 'polite' | 'assertive';
    'aria-hidden'?: boolean;
}

/** The node's `@accessibility`, as ARIA attributes (explicit values win over what the component infers). */
export function ariaOf(env: A2uiEnv, component: A2uiComponent, at: NodeAt): NodeAria {
    const raw = component['@accessibility'];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const a11y = raw as Record<string, unknown>;
    const out: NodeAria = {};
    const label = evalText(env, at, a11y.label);
    if (label) out['aria-label'] = label;
    const description = evalText(env, at, a11y.description);
    if (description) out['aria-description'] = description;
    if (a11y.live === 'polite' || a11y.live === 'assertive' || a11y.live === 'off') out['aria-live'] = a11y.live;
    if (a11y.hidden !== undefined && evalBool(env, at, a11y.hidden)) out['aria-hidden'] = true;
    return out;
}

// Static strings, so the stylesheet has them: a weight is a share of the row, 1 to 6.
const WEIGHT_GROW = ['', 'grow', 'grow-[2]', 'grow-[3]', 'grow-[4]', 'grow-[5]', 'grow-[6]'];

/**
 * The narrowest a weighted cell gets before the row wraps: room for a word or a figure, or for an icon only the icon
 * (the sky between the day and the temperatures of a forecast row). The basis is 0, so equal weights in rows of the
 * same width line up as columns.
 */
const TEXT_MIN = 'min-w-[min(100%,9rem)]';
const ICON_MIN = 'min-w-6';

/** The flex class for a node's `weight`, or ''. */
export function weightClass(component: A2uiComponent): string {
    const w = component.weight;
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) return '';
    const min = component.component === 'Icon' ? ICON_MIN : TEXT_MIN;
    return `${min} ${WEIGHT_GROW[Math.min(6, Math.max(1, Math.round(w)))]} basis-0`;
}

/** What a component renderer puts on its outer element. */
export interface NodeShell {
    aria: NodeAria;
    className: string;
}

/** The props of every component renderer: the component, where it sits (its own id on the trail), its shell. */
export interface NodeProps {
    c: A2uiComponent;
    at: NodeAt;
    shell: NodeShell;
}
