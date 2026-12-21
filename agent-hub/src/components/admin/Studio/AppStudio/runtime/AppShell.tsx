import { menuAppearance } from '@shared/appDefinition/menuAppearance.mts';
import useContainerWidth from '@/components/shared/useContainerWidth';
import { appDesignProps, NAV_STYLES, NAV_DEFAULT_STYLE, type AppDesign } from './appDesign';
import './app-tokens.css';
import WorkspaceBar, { MenuSearch } from './shell/WorkspaceBar';
import { menuDesign } from './shell/menuAppearance';
import './shell/menuAppearance.css';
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
    nav?: { groups?: NonNullable<NavDefinition['nav']>['groups']; style?: string; appearance?: unknown };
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

function shellState({ definition, previewRole, screenId }: AppShellProps) {
    const model = navModel(definition, previewRole);
    const opts = shellOptions(definition, previewRole);
    const look = menuAppearance(definition?.nav?.appearance);
    const showNav = model.flat.length > (look.showSingle ? 0 : 1);
    const style = definition?.nav?.style;
    const navStyle = NAV_STYLES.includes(style) ? style : NAV_DEFAULT_STYLE;
    const workspace = navStyle === 'workspace';
    const sidebar = workspace || navStyle === 'sidebar' || navStyle === 'rail';
    const activeScreen = model.flat.find(s => s.id === screenId)
        || definition?.screens?.find(s => s.id === screenId && roleAllows(s, previewRole)) || null;
    return { model, opts, look, navStyle, workspace, sidebar, activeScreen, showNav };
}

function useShellState(props: AppShellProps) {
    const state = shellState(props);
    const { workspace, opts, look, showNav } = state;
    const { editorSidebar } = props;
    const [shellRef, width] = useContainerWidth();
    const mobile = width !== null && (width < 640 || (workspace && !opts.headerHidden && width <= 740));
    const narrow = width !== null && width < 880 && look.initialState !== 'expanded';
    const collapsedDefault = narrow || editorSidebar ? narrow || look.initialState === 'collapsed' : undefined;
    const bottom = mobile && !opts.none && !opts.headerHidden && look.mobile === 'bottom'
        && (showNav || opts.items.length > 0);
    return { ...state, shellRef, mobile, bottom, collapsedDefault };
}

type ShellState = ReturnType<typeof useShellState>;

function shellProps(definition: ShellDefinition | null, state: ShellState) {
    const design = appDesignProps(definition);
    const theme = themeVars(definition?.theme);
    const menu = menuDesign(state.look, theme['--app-primary']!, state.mobile, state.bottom);
    const className = [
        'app-shell flex w-full h-full min-h-0', state.sidebar ? 'flex-row' : 'flex-col',
        state.workspace && 'app-workspace', design.className, menu.className,
    ].filter(Boolean).join(' ');
    return {
        className,
        'data-app-appearance': definition?.theme?.appearance || 'auto',
        'data-app-shell-none': state.opts.none || undefined,
        style: { ...theme, ...design.style, ...menu.style, background: CANVAS_GROUND, color: 'var(--text-primary)' },
    };
}

type HeaderProps = AppShellProps & { state: ShellState; search?: React.ReactNode };

function ShellHeader({ state, search, definition, viewer = null, onExit = null, onNavigate, screenId, editorSidebar }: HeaderProps) {
    const { workspace, opts, sidebar, model, activeScreen, bottom } = state;
    const mobileProps = { model, activeScreen, onNavigate, items: opts.items };
    if (opts.none || opts.headerHidden) {
        const corner = <ShellCorner {...mobileProps} viewer={viewer} onExit={onExit}
            model={opts.none ? null : model} items={opts.none ? [] : opts.items} />;
        return sidebar ? <div className="app-menu-corner sm:hidden">{corner}</div> : corner;
    }
    if (workspace) {
        return <WorkspaceBar model={model} screen={activeScreen} items={opts.items} viewer={viewer}
            onNavigate={onNavigate} onExit={onExit} editor={editorSidebar} bottom={bottom} search={search} />;
    }
    if (sidebar) {
        return <MobileNav {...mobileProps} variant="bar" brand={<Brand definition={definition} />}
            search={search} hideTrigger={bottom} showSingle={state.look.showSingle} viewer={state.mobile ? viewer : null} onExit={onExit} />;
    }
    return <TopNav state={state} search={search} definition={definition} onNavigate={onNavigate} screenId={screenId} viewer={viewer} onExit={onExit} />;
}

function TopNav({ state, definition, search, onNavigate, screenId, viewer = null, onExit }: HeaderProps) {
    const { model, activeScreen, opts, showNav, navStyle, bottom } = state;
    return (
        <header className="app-menu-header flex items-center gap-4 border-b px-4 shrink-0 [border-color:var(--border-default)]! [background:var(--bg-card)]">
            <Brand definition={definition} />
            {showNav && (navStyle === 'mega' && model.groups.length ? (
                <NavMega model={model} screenId={screenId} onNavigate={onNavigate} />
            ) : <NavTabs screens={model.flat} screenId={screenId} onNavigate={onNavigate} />)}
            {search}
            <NavLinks variant="bar" items={opts.items} screenId={screenId} onNavigate={onNavigate} />
            <div className="ml-auto flex items-center gap-2 min-w-0">
                {!bottom && (showNav || opts.items.length > 0) && <MobileNav model={model} activeScreen={activeScreen} onNavigate={onNavigate} items={opts.items} />}
                <UserMenu viewer={viewer} onExit={onExit} direction="down" />
            </div>
        </header>
    );
}

export default function AppShell(props: AppShellProps) {
    const { definition, screenId, onNavigate, viewer = null, appId, onExit, children } = props;
    const state = useShellState(props);
    const { shellRef, model, opts, look, navStyle, workspace, sidebar, activeScreen, bottom, collapsedDefault } = state;
    const search = !opts.none && !opts.headerHidden && (look.showSearch ?? workspace)
        ? <MenuSearch model={model} items={opts.items} onNavigate={onNavigate} editor={props.editorSidebar} /> : null;
    const searchInSide = sidebar && !workspace && !state.mobile;
    // Keep the content column and main at the same place in the React tree. Switching
    // menu layout in Studio must not recreate the running project or discard form input.
    return (
        <div ref={shellRef} {...shellProps(definition, state)}>
            {sidebar && <NavSidebar
                definition={definition} model={model} screenId={screenId} onNavigate={onNavigate}
                viewer={workspace && !opts.headerHidden ? null : viewer}
                workspace={workspace} appId={appId} onExit={onExit} railed={navStyle === 'rail'}
                items={workspace && !opts.headerHidden ? secondaryItems(opts.items) : opts.items}
                collapsedDefault={collapsedDefault} look={look} search={searchInSide ? search : null}
            />}
            <div className={`flex flex-col flex-1 min-w-0 min-h-0${opts.headerHidden || opts.none ? ' relative' : ''}`}>
                <ShellHeader {...props} state={state} search={searchInSide ? null : search} />
                <main className="flex flex-col flex-1 min-h-0 overflow-auto">
                    <AppCustomCss definition={definition} appId={appId} />
                    <AppKbNotice definition={definition} />
                    {children}
                </main>
                <ShellFooter text={opts.footerText} />
                {bottom && <MobileNav variant="bottom" model={model} activeScreen={activeScreen} onNavigate={onNavigate} items={opts.items} />}
            </div>
        </div>
    );
}
