import { lazy, Suspense, useState } from 'react';
import { WORKFLOW_IMPORTS_ENABLED } from '@/shared/automation/workflowImports.mts';
import type { DesignerState } from '../useDesignerShell';

const WindmillImportDialog = lazy(() => import('./WindmillImportDialog'));

/**
 * "Import from Windmill": the dialog, and what its buttons do here. "Complete
 * with AI" opens the AI builder on the imported draft with the briefing in its
 * input box (the person sends it; nothing runs or goes live by itself);
 * "Open in the builder" just opens the draft.
 */
export default function useWindmillImportEntry(d: DesignerState, refresh: () => unknown) {
    const [open, setOpen] = useState<'windmill' | { file?: File } | null>(null);
    const openDraft = (automationId: string, brief: string) => {
        setOpen(null);
        d.setAutoSendInput(null);
        d.setPatternOrigin(null);
        d.setBuilderInitialTab(null);
        d.setPresetChatInput(brief);
        d.setBuilderAutomationId(automationId);
    };
    const dialog = open ? (
        <Suspense fallback={null}>
            <WindmillImportDialog
                open
                workflows={open !== 'windmill'}
                initialFile={open === 'windmill' ? undefined : open.file}
                onClose={() => setOpen(null)}
                onImported={() => { void refresh(); }}
                onCompleteWithAi={openDraft}
                onOpenAutomation={(id) => openDraft(id, '')}
            />
        </Suspense>
    ) : null;
    const openWorkflows = WORKFLOW_IMPORTS_ENABLED ? (file?: File) => setOpen({ file }) : null;
    return { openDialog: () => setOpen('windmill'), openWorkflows, dialog };
}
