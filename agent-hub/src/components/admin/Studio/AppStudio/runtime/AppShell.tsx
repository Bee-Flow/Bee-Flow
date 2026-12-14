import useContainerWidth from '@/components/shared/useContainerWidth';
import { appDesignProps, NAV_STYLES, NAV_DEFAULT_STYLE, type AppDesign } from './appDesign';
import './app-tokens.css';
import WorkspaceBar from './shell/WorkspaceBar';
import { roleAllows } from './roleGate';
import Brand from './shell/Brand';
import MobileNav from './shell/MobileNav';
import NavMega from './shell/NavMega';
import { navModel, type NavDefinition } from './shell/navModel';
import NavSidebar from './shell/NavSidebar';
import NavTabs from './shell/NavTabs';
import UserMenu from './shell/UserMenu';
import NavLinks from './shell/NavLinks';
import { ShellCorner, ShellFooter } from './shell/ShellParts';
import { shellOptions } from './shell/shellOptions';
import AppCustomCss from './AppCustomCss';
import AppKbNotice from './shell/AppKbNotice';
import { CANVAS_GROUND, themeVars } from './themeVars';
import type { NavigateFn } from './actionRunner/runnerContext';
import type { AppDefinition } from '../inspector/appDefinition';
import type { UserMenuViewer } from './shell/UserMenu';
import type React from 'react';

/**
 * App Studio runtime — the fixed app chrome for run/preview. Since A2 this is
 * a thin dispatcher over the shell system in ./shell/:
 *
 *   nav.style 'tabs' (default) — top bar: Brand + NavTabs (flattened groups,
 *     measured overflow into a "Meer" menu) + UserMenu; below 640px the tabs
 *     give way to MobileNav's bottom-sheet drawer.
 *   nav.style 'sidebar' — NavSidebar (brand on top, grouped items,
 *     collapsible) next to the content column; no top bar on desktop, a
 *     brand+drawer bar on mobile.
 *   nav.style 'workspace' — an expanded sidebar, a screen finder and a shortcut bar.
 *   nav.style 'rail' — the same sidebar, permanently icon-only.
 *   nav.style 'mega' — top bar where each nav GROUP opens a panel of screens
 *     with descriptions. With no groups declared it falls back to NavTabs, so
 *     the choice degrades into the default rather than into an empty bar.
 *   nav.style 'none' (schema 3) — no navigation chrome; a corner keeps the
 *     viewer's menu. nav.header 'hidden' drops the top bar (the phone bar of a
 *     sidebar) for the same corner, with the screen menu. nav.items, nav.footerText
 *     and nav.brand add links, a footer line and the brand (shell/shellOptions.ts).
 *
 * Without a definition.nav the tabs layout renders exactly like the pre-A2
 * shell (modulo the drawer replacing the old native <select> — an approved
 * universal-polish item). Screen content renders as {children} (usually
 * AppRenderer). `viewer`/`appId`/`onExit` are optional: the editor preview
 * passes its preview user (or null) and no onExit.
 */

interface ShellDefinition extends NavDefinition {
    nav?: { groups?: NonNullable<NavDefinition['nav']>['groups']; style?: string; };
    design?: AppDesign;
    meta?: AppDefinition['meta'];
    theme?: Record<string, string>;
    [key: string]: unknown;
}

interface AppShellProps {
    definition: ShellDefinition | null;
    appId?: string | null;
    onExit?: (() => void) | null;
    screenId?: string | null;
    onNavigate: NavigateFn | null;
    viewer?: UserMenuViewer | null;
    /**
     * The role the viewer runs as (AppRenderer's previewRole): every nav entry and nav.items
     * link to a screen this role may not open is left out. Null/'owner' shows everything.
     */
    previewRole?: string | null;
    /** The edit canvas follows its own width, separate from the viewer's navigation preferences. */
    editorSidebar?: boolean;
    children?: React.ReactNode;
}

/** The toolbar already offers the first three screen shortcuts. */
function secondaryItems(items: ReturnType<typeof shellOptions>['items']) {
    const top = new Set(items.filter(item => item.screenId).slice(0, 3));
    return items.filter(item => !top.has(item));
}

export default function AppShell({
    definition,
    screenId,
    onNavigate,
    viewer = null,
    appId = null,
    onExit = null,
    previewRole = null,
    editorSidebar,
    children,
}: AppShellProps) {
    const screens = definition?.screens || [];
    const activeScreen = screens.find((s) => s.id === screenId && roleAllows(s, previewRole)) || null;
    const model = navModel(definition, previewRole);
    const showNav = model.flat.length > 1;
    const navStyle = NAV_STYLES.includes(definition?.nav?.style)
        ? ((definition as ShellDefinition).nav as { style?: string; }).style
        : NAV_DEFAULT_STYLE;
    // Measure the shell, which can be much narrower than the window when embedded.
    // Automatic folding never replaces the viewer's saved preference for larger screens.
    const workspace = navStyle === 'workspace';
    const [shellRef, width] = useContainerWidth(navStyle === 'sidebar' || workspace);
    const narrow = width !== null && width < 880;
    // Design layer (App Design v2) — identity in, nothing out.
    const design = appDesignProps(definition);

    const rootClass = (layout: string) =>
        `app-shell flex ${layout} w-full h-full min-h-0${design.className ? ` ${design.className}` : ''}`;
    const rootStyle = {
        ...themeVars(definition?.theme),
        ...design.style,
        background: CANVAS_GROUND,
        color: 'var(--text-primary)',
    };
    const appearance = definition?.theme?.appearance || 'auto';

    /*
     * `flex flex-col` on <main> so a full-height renderer and a sibling banner
     * (ConnectionsPreflight) share the box instead of the banner pushing
     * 100%-of-main past the bottom. Harmless for a normal screen.
     */
    const main = <main className="flex flex-col flex-1 min-h-0 overflow-auto"><AppCustomCss definition={definition} appId={appId} /><AppKbNotice definition={definition} />{children}</main>;

    // The shell options (schema 3, shell/shellOptions.ts); an app without them gets none of these parts.
    const opts = shellOptions(definition, previewRole);
    const footer = <ShellFooter text={opts.footerText} />;
    const corner = (withNav: boolean) => (
        <ShellCorner model={withNav ? model : null} activeScreen={activeScreen} onNavigate={onNavigate} viewer={viewer} onExit={onExit} items={withNav ? opts.items : []} />
    );

    // nav.style 'none': no navigation chrome, only the corner with the viewer's menu.
    if (opts.none) {
        return (
            <div className={rootClass('flex-col relative')} data-app-appearance={appearance} style={rootStyle} data-app-shell-none="true">
                {corner(false)}
                {main}
                {footer}
            </div>
        );
    }

    if (workspace || navStyle === 'sidebar' || navStyle === 'rail') {
        return (
            <div ref={shellRef} className={rootClass(workspace ? 'flex-row app-workspace' : 'flex-row')} data-app-appearance={appearance} style={rootStyle}>
                <NavSidebar
                    definition={definition}
                    model={model}
                    screenId={screenId}
                    onNavigate={onNavigate}
                    viewer={workspace && !opts.headerHidden ? null : viewer}
                    workspace={workspace}
                    appId={appId}
                    onExit={onExit}
                    railed={navStyle === 'rail'}
                    items={workspace && !opts.headerHidden ? secondaryItems(opts.items) : opts.items}
                    collapsedDefault={editorSidebar || narrow ? narrow : undefined}
                />
                <div className={`flex flex-col flex-1 min-w-0 min-h-0${opts.headerHidden ? ' relative' : ''}`}>
                    {opts.headerHidden ? <div className="sm:hidden">{corner(true)}</div> : workspace ? (
                        <WorkspaceBar model={model} screen={activeScreen} items={opts.items} viewer={viewer}
                            onNavigate={onNavigate} onExit={onExit} editor={editorSidebar} />
                    ) : (
                        <MobileNav
                            variant="bar"
                            model={model}
                            activeScreen={activeScreen}
                            onNavigate={onNavigate}
                            brand={<Brand definition={definition} />}
                            items={opts.items}
                        />
                    )}
                    {main}
                    {footer}
                </div>
            </div>
        );
    }

    // nav.header 'hidden': no top bar; the corner carries the screen menu and the viewer's menu.
    if (opts.headerHidden) {
        return (
            <div className={rootClass('flex-col relative')} data-app-appearance={appearance} style={rootStyle}>
                {corner(true)}
                {main}
                {footer}
            </div>
        );
    }

    return (
        <div className={rootClass('flex-col')} data-app-appearance={appearance} style={rootStyle}>
            <header
                className="flex items-center gap-4 border-b px-4 shrink-0 [border-color:var(--border-default)]! [background:var(--bg-card)]"
            >
                <Brand definition={definition} />
                {showNav ? (
                    // 'mega' without groups has nothing to open, so it renders
                    // as the tab row it would otherwise be hiding.
                    navStyle === 'mega' && model.groups.length ? (
                        <NavMega model={model} screenId={screenId} onNavigate={onNavigate} />
                    ) : (
                        <NavTabs screens={model.flat} screenId={screenId} onNavigate={onNavigate} />
                    )
                ) : null}
                <NavLinks variant="bar" items={opts.items} screenId={screenId} onNavigate={onNavigate} />
                <div className="ml-auto flex items-center gap-2 shrink-0">
                    {showNav || opts.items.length ? (
                        <MobileNav
                            variant="inline"
                            model={model}
                            activeScreen={activeScreen}
                            onNavigate={onNavigate}
                            items={opts.items}
                        />
                    ) : null}
                    <UserMenu viewer={viewer} onExit={onExit} direction="down" />
                </div>
            </header>
            {main}
            {footer}
        </div>
    );
}
