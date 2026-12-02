// The assistant beside the grid: ask about the sheet, or tell it what to
// change. The conversation lives in useSheetAssistant (owned by the editor,
// so closing the panel does not lose it).

import useTranslation from '@/hooks/useTranslation';
import { BeePanel } from '../editor/BeePanel';
import SheetAssistantComposer from './SheetAssistantComposer';
import SheetAssistantMessages, { Suggestions } from './SheetAssistantMessages';
import type { SelectionKind } from './sheetModel';
import type { AssistantTier } from './useAssistantTier';
import type { SheetAssistant } from './useSheetAssistant';

export interface SheetAssistantPanelProps {
    assistant: SheetAssistant;
    /** "B2:D9" or "C4": the selection that travels with a question. */
    selection: string | null;
    selectionKind?: SelectionKind;
    /** The depth slider's state (owned by the editor, shared with the inline ask). */
    tier: AssistantTier | null;
    readOnly: boolean;
    onClose: () => void;
}

export default function SheetAssistantPanel({ assistant, selection, selectionKind, tier, readOnly, onClose }: SheetAssistantPanelProps) {
    const { t } = useTranslation();
    const { messages, busy } = assistant;
    const ask = (text: string) => { assistant.send(text, selection, tier?.value ?? 'auto', selectionKind).catch(() => undefined); };
    return (
        <BeePanel onClose={onClose} testId="sheet-assistant">
            {readOnly && <p className="shrink-0 m-0 px-3 py-2 text-[12px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">{t('spreadsheet.assistant.read_only', 'View only: I can answer questions but not change cells.')}</p>}
            {messages.length === 0 && !busy
                ? <div className="flex-1 min-h-0 overflow-y-auto"><Suggestions onPick={ask} disabled={busy} /></div>
                : <SheetAssistantMessages messages={messages} busy={busy} onStop={assistant.stop} tiers={tier?.tiers ?? {}} readOnly={readOnly} onUndo={assistant.undo} onRetry={assistant.retry} />}
            <SheetAssistantComposer selection={selection} tier={tier} busy={busy} readOnly={readOnly} onSend={ask} />
        </BeePanel>
    );
}
