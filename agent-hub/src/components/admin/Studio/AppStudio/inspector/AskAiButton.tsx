import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';

const AI_BTN = 'inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)]';

/** The small "… with AI" button of the plain-language panels: it drafts a request in the chat, it does not send it. */
export default function AskAiButton({ children, onClick, disabled = false }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
    return (
        <button type="button" className={AI_BTN} onClick={onClick} disabled={disabled}>
            <Sparkles className="h-3 w-3 shrink-0 text-[var(--type-ai)]" aria-hidden="true" />
            {children}
        </button>
    );
}
