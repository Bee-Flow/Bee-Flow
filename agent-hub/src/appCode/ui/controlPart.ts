import type { CSSProperties } from 'react';

/** SDK controls forward only the visual attributes to their own DOM root.
 * This keeps keyboard/focus behaviour and layout identical without an extra wrapper. */
export function controlPart(props: object, style?: CSSProperties) {
    const values = props as Record<string, unknown>;
    const id = values['data-bf-part'];
    if (typeof id !== 'string') return style ? { style } : {};
    return {
        'data-bf-part': id,
        'data-bf-selected': values['data-bf-selected'] === '' ? '' : undefined,
        'data-bf-compact': values['data-bf-compact'] === '' ? '' : undefined,
        style: { ...style, ...values.style as CSSProperties },
        onClick: typeof values.onClick === 'function' ? values.onClick as () => void : undefined,
    };
}
