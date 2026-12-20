import useWindmillImportEntry from './windmillImport/useWindmillImportEntry';
import useOpenApiImportEntry from './openApiImport/useOpenApiImportEntry';
import type { AutomationLibrary } from './useAutomationLibrary';
import type { DesignerState } from './useDesignerShell';

export default function useImportEntries(designer: DesignerState, library: AutomationLibrary) {
    const windmill = useWindmillImportEntry(designer, library.fetchAutomations);
    const openApi = useOpenApiImportEntry(designer, library);
    return { windmill, openApi };
}
