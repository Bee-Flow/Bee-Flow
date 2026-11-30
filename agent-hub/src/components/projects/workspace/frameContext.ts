// True inside the project frame (components/projects/frame): the frame's page
// header says where you are and its Item page scrolls, pads and sets the
// width, so a tab's own section header shrinks to its toolbar row and a list
// column drops its own scroll (studioParts, workspaceUi).
import { createContext } from 'react';

export const InProjectFrame = createContext(false);

/**
 * Where an item opened inside a tab (a team chat) puts its own page header:
 * the frame then shows that header in place of the project's header and tabs,
 * so the breadcrumb is the one way back. `undefined`: no frame around (the
 * item draws its header itself); `null`: the frame's slot is not there yet.
 */
export const FrameItemHeaderSlot = createContext<HTMLElement | null | undefined>(undefined);
