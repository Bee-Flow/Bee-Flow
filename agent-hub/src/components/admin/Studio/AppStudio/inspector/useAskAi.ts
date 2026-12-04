import { useCallback } from 'react';
import type { DraftContext } from '../chat/builderPaneModel';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { focusAiComposer } from '../editor/header/headerModel';

/**
 * "Change with AI": hands the text to the chat composer (opening the pane when it is collapsed).
 * It is only a draft, the person sends it. Outside the editor shell there is no draft channel, so
 * the composer, if one is on the page, just gets the focus.
 */
export default function useAskAi(): (text: string, context?: DraftContext) => void {
    const askAi = useEditorChrome()?.askAi;
    return useCallback((text: string, context?: DraftContext) => {
        if (askAi) askAi(text, context);
        else focusAiComposer();
    }, [askAi]);
}
