// True inside the project frame (components/projects/frame): the frame's page
// header says where you are and its Item page scrolls, pads and sets the
// width, so a tab's own section header shrinks to its toolbar row and a list
// column drops its own scroll (studioParts, workspaceUi).
import { createContext } from 'react';

export const InProjectFrame = createContext(false);
