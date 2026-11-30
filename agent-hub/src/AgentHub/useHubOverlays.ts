import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { OPEN_MEMORY_PANEL_EVENT } from '../utils/memoryMode';
import { AGENTS_OVERLAY_PATH, HUB_HOME_PATH, themePreviewHints } from './hubUrl';
import { useSearchHotkey } from '../components/search/openSearch';
import { useLocation } from '../router/history';

interface HubOverlaysArgs {
    /** The routed full-page views: opening any of them closes the Projects views. */
    pages: { showSettings: boolean; showAgentDesigner: boolean; showAgentWizard: boolean; showStudio: boolean; showSkillsPanel: boolean };
    setShowProjectsStore: Dispatch<SetStateAction<boolean>>;
    setActiveProjectId: Dispatch<SetStateAction<string | null>>;
}

/**
 * The hub's panel and overlay switches: design mode, the agent store
 * (marketplace), search, the memory panel and the agent menu, with the three
 * things that open them from outside (Theme Studio preview hints, the memory
 * event, Cmd/Ctrl+K).
 *
 * The Agents overlay has an address of its own (/app/agents): opening it adds a
 * history entry, so Back from an agent picked there returns to the overlay, and
 * Back from the overlay to the screen it was opened over.
 */
export default function useHubOverlays({ pages, setShowProjectsStore, setActiveProjectId }: HubOverlaysArgs) {
    const [designMode, setDesignMode] = useState(false);
    const [showMarketplace, setShowMarketplace] = useState(() => window.location.pathname === AGENTS_OVERLAY_PATH);
    // A move to another place closes the overlay. Projects in the menu only changes the address, and the overlay
    // is drawn above the projects: without this the menu marked Projects while Agents stayed on screen. Only an
    // overlay that was already open is closed: opening it together with a move (from Cowork) must not shut it.
    const location = useLocation();
    const [last, setLast] = useState({ location, open: showMarketplace });
    if (last.location !== location || last.open !== showMarketplace) {
        setLast({ location, open: showMarketplace });
        const moved = last.location !== location;
        if (last.open && showMarketplace && moved && location.pathname !== AGENTS_OVERLAY_PATH) setShowMarketplace(false);
        // And a move TO its address opens it (the search's "Agents" place goes there by address).
        if (!showMarketplace && moved && location.pathname === AGENTS_OVERLAY_PATH) setShowMarketplace(true);
    }
    // Whether this hub added the overlay's history entry (and may step back over it on close).
    const overlayEntryRef = useRef(false);
    // A Theme Studio preview can ask for the search overlay to start open.
    const [showSearch, setShowSearch] = useState(() => themePreviewHints().openSearch);
    const [showMemoryPanel, setShowMemoryPanel] = useState(false);
    const [showAgentMenu, setShowAgentMenu] = useState(false);

    // Message rows (the "Memory used" and "Remembered" lines) ask for the panel
    // by event: they sit too deep in the tree to be handed a callback.
    useEffect(() => {
        const open = () => setShowMemoryPanel(true);
        window.addEventListener(OPEN_MEMORY_PANEL_EVENT, open);
        return () => window.removeEventListener(OPEN_MEMORY_PANEL_EVENT, open);
    }, []);

    // The overlay's address follows the overlay. Closed in place (its close
    // button), the entry it added is stepped back over; closed by picking an
    // agent or a chat, that pick has already written its own address.
    useEffect(() => {
        const onOverlayPath = window.location.pathname === AGENTS_OVERLAY_PATH;
        if (showMarketplace) {
            if (!onOverlayPath) {
                window.history.pushState({ hub: true }, '', AGENTS_OVERLAY_PATH);
                overlayEntryRef.current = true;
            }
            return;
        }
        if (onOverlayPath) {
            if (overlayEntryRef.current) window.history.back();
            else window.history.replaceState({ hub: true }, '', HUB_HOME_PATH);
        }
        overlayEntryRef.current = false;
    }, [showMarketplace]);

    // Back and Forward: the overlay is open exactly on its own address.
    useEffect(() => {
        const onPop = () => {
            const open = window.location.pathname === AGENTS_OVERLAY_PATH;
            // An entry this hub wrote has the screen it was opened over before it.
            overlayEntryRef.current = open && (window.history.state as { hub?: unknown } | null)?.hub === true;
            setShowMarketplace(open);
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    // Cmd/Ctrl+K from every screen of the hub, and the phone's magnifier (by event).
    useSearchHotkey(setShowSearch);

    // Close the Projects views when the user navigates to a chat (agent or direct).
    // Mirrors how the agent marketplace closes itself in handleSelectAgent etc.
    const { showSettings, showAgentDesigner, showAgentWizard, showStudio, showSkillsPanel } = pages;
    useEffect(() => {
        if (showMarketplace || showSettings || showAgentDesigner || showAgentWizard || showStudio || showSkillsPanel) {
            setShowProjectsStore(false);
            setActiveProjectId(null);
        }
    }, [showMarketplace, showSettings, showAgentDesigner, showAgentWizard, showStudio, showSkillsPanel, setShowProjectsStore, setActiveProjectId]);

    return {
        designMode, setDesignMode,
        showMarketplace, setShowMarketplace,
        showSearch, setShowSearch,
        showMemoryPanel, setShowMemoryPanel,
        showAgentMenu, setShowAgentMenu,
    };
}
