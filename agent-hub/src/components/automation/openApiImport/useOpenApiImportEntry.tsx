import { lazy, Suspense, useState } from 'react';
import type { AutomationLibrary } from '../useAutomationLibrary';
import type { DesignerState } from '../useDesignerShell';
import type { ApiPreview } from './openApi';

const OpenApiImportDialog = lazy(() => import('./OpenApiImportDialog'));

export default function useOpenApiImportEntry(designer: DesignerState, library: AutomationLibrary) {
    const [open, setOpen] = useState<{ initial?: ApiPreview | null } | null>(null);
    const dialog = open ? (
        <Suspense fallback={null}>
            <OpenApiImportDialog
                initial={open.initial}
                onClose={() => setOpen(null)}
                create={library.automationApi.createStep}
                onSaved={() => { void library.fetchSteps(); }}
                openDraft={id => { setOpen(null); designer.openBlock(id); }}
            />
        </Suspense>
    ) : null;
    return { openDialog: () => setOpen({}), preview: (initial: ApiPreview | null) => setOpen({ initial }), dialog };
}
