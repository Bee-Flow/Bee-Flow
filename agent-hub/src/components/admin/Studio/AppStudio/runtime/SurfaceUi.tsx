import { useEffect, useId, useState, type ReactNode } from 'react';
import { clearWorkspaces } from './localFiles/workspace';
import { UiStore, UiStoreContext } from './uiState';

/**
 * One state lifetime per app visit. Changing a viewer, role, draft or app remounts
 * this boundary. Navigating inside the app keeps the selection and drill path.
 */
export default function SurfaceUi({ children }: { children: ReactNode }) {
    const id = useId();
    const [store] = useState(() => new UiStore(id));
    useEffect(() => () => clearWorkspaces(store), [store]);
    return <UiStoreContext.Provider value={store}>{children}</UiStoreContext.Provider>;
}
