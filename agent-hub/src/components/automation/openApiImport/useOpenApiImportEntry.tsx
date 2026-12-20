import { lazy, Suspense, useState } from 'react';
import type { AutomationLibrary } from '../useAutomationLibrary';
import type { DesignerState } from '../useDesignerShell';

const OpenApiImportDialog = lazy(() => import('./OpenApiImportDialog'));

export default function useOpenApiImportEntry(designer: DesignerState, library: AutomationLibrary) {
    const [open, setOpen] = useState(false);
    const dialog = open ? (
        <Suspense fallback={null}>
            <OpenApiImportDialog
                onClose={() => setOpen(false)}
                create={library.automationApi.createStep}
                onSaved={() => { void library.fetchSteps(); }}
                openDraft={id => { setOpen(false); designer.openBlock(id); }}
            />
        </Suspense>
    ) : null;
    return { openDialog: () => setOpen(true), dialog };
}
