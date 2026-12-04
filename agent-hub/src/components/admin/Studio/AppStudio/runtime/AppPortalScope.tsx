import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PortalRoot, usePortalRoot } from '@/components/shared/portalRoot';

/**
 * The app's theme around a dialog that portals out of the app.
 *
 * The theme lives on the app's own roots only: the screen root (`.app-runtime`) and the shell
 * (`.app-shell`) carry the --app-* variables, the design classes, `data-app-appearance` and the
 * pinned platform tokens. A shared <Modal> portals to the end of <body>, outside both, so a
 * dialog would lose the app's primary and accent, radius, tokens, shadows, dark palette and
 * pinned appearance. This renders an empty host next to the app's overlays (the device frame's
 * body in the editor preview) and hands it to the dialog as its portal root; the host carries
 * what the nearest app root carries, copied from that root itself, so it cannot drift from
 * what themeVars / appDesignProps / the screen's theme scope write there.
 *
 * Nothing renders while closed, so a closed dialog adds no element to the app.
 */

const APP_ROOT = '.app-runtime, .app-shell';

/** The classes of an app root that belong to its theme: the app-* ones, minus those of the screen's own transitions and canvas. */
const isThemeClass = (name: string): boolean => name.startsWith('app-') && !name.startsWith('app-screen');

/** Lay the nearest app root's theme (classes, appearance, inline variables) over the host. */
function carryTheme(root: HTMLElement, host: HTMLElement): void {
    host.className = ['app-portal-scope', ...Array.from(root.classList).filter(isThemeClass)].join(' ');
    const appearance = root.getAttribute('data-app-appearance');
    if (appearance) host.setAttribute('data-app-appearance', appearance);
    host.style.cssText = root.getAttribute('style') ?? '';
    // The host is not a ground: the dialog brings its own surface and veil.
    host.style.removeProperty('background');
}

interface Props {
    /** Whether the dialog inside is open; closed renders the children as they are. */
    open: boolean;
    children: ReactNode;
}

export default function AppPortalScope({ open, children }: Props) {
    const base = usePortalRoot();
    const anchor = useRef<HTMLSpanElement>(null);
    const [host, setHost] = useState<HTMLElement | null>(null);

    // The host takes the theme the moment it exists (the anchor, rendered before it, is already
    // attached), so the dialog never paints one frame without it.
    const takeHost = useCallback((el: HTMLElement | null) => {
        const root = el ? anchor.current?.closest<HTMLElement>(APP_ROOT) : null;
        if (el && root) carryTheme(root, el);
        setHost(el);
    }, []);

    if (!open) return <>{children}</>;
    return (
        <>
            <span ref={anchor} hidden data-app-portal-anchor="" />
            {base ? createPortal(<div ref={takeHost} data-app-portal-scope="" />, base) : null}
            {host ? <PortalRoot.Provider value={host}>{children}</PortalRoot.Provider> : null}
        </>
    );
}
