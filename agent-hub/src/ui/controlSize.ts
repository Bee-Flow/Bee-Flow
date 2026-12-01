import { createContext, useContext } from 'react';

/**
 * The size the controls of a bar take when they do not ask for one: a page header holds its buttons at 28 px,
 * so the primary action, the secondary ones and the "more" menu are the same height on every page.
 * Outside a bar there is no context and a control is its normal size (36 px).
 */
export type ControlSize = 'md' | 'sm';

export const ControlSizeContext = createContext<ControlSize | null>(null);

export function useControlSize(own: ControlSize | undefined): ControlSize {
    const fromBar = useContext(ControlSizeContext);
    return own ?? fromBar ?? 'md';
}
