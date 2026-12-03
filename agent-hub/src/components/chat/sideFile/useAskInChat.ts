// "Ask about this" in the file panel: the message box takes the cursor (and what was typed in the panel). When the
// panel hides that box (full screen on a phone, or a layer over the chat home, whose box sits under it) the panel
// steps back to the chat first; the selection stays and shows as chips above the box.
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { usePanelLayout } from './panelLayout';
import { focusComposer } from './sideFileEvents';

export default function useAskInChat(state: Pick<SideFileState, 'dismiss'>, fullScreen: boolean): (typed?: string) => void {
    const { coversComposer = false } = usePanelLayout();
    return (typed?: string) => {
        if (fullScreen || coversComposer) state.dismiss();
        focusComposer(typed ?? '');
    };
}
