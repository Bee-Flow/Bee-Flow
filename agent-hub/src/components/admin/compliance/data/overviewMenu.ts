import { createContext, type ReactNode } from 'react';

// The desktop frame owns the drawer. The overview puts its trigger next to settings.
export const OverviewMenu = createContext<ReactNode>(null);
