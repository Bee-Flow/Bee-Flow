import { ArrowUpLeft, Database, Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

function AppSketch() {
    return (
        <div className="relative mb-1 flex h-[82px] w-40 items-center justify-center" aria-hidden>
            <div className="absolute inset-x-5 inset-y-2 -rotate-6 rounded-xl bg-[color-mix(in_srgb,var(--editor-accent)_14%,transparent)]" />
            <div className="relative grid h-[72px] w-28 grid-cols-[22px_1fr] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] shadow-sm">
                <div className="flex flex-col items-center gap-1.5 bg-[var(--editor-accent)] py-2 text-white">
                    <Database size={12} />
                    {[1, 2, 3].map(n => <span className="h-0.5 w-2.5 rounded bg-current opacity-65" key={n} />)}
                </div>
                <svg viewBox="0 0 80 66" fill="currentColor" className="text-[var(--editor-accent)]">
                    <rect x="8" y="9" width="32" height="4" rx="2" opacity=".8" />
                    <rect x="8" y="18" width="52" height="3" rx="1.5" opacity=".22" />
                    {[12, 21, 14, 25, 19, 29].map((h, i) => <rect key={h} x={8 + i * 11} y={57 - h} width="8" height={h} rx="2" opacity={0.38 + i * 0.1} />)}
                </svg>
            </div>
            <span className="absolute right-2 top-0 rounded-lg bg-[var(--bg-primary)] p-1.5 text-[var(--editor-accent)] shadow-sm">
                <Sparkles size={20} />
            </span>
        </div>
    );
}

/** Open the same editable request as the side panel, retaining anything the author already wrote. */
export default function BlankAppStart({ onCompose }: { onCompose: () => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex w-full max-w-[410px] flex-col items-center gap-2 text-center">
            <AppSketch />
            <span className="text-lg font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
                {t('studio_workspace.start_app', 'Build the whole app with AI')}
            </span>
            <span className="text-[13px] leading-5 text-[var(--text-secondary)]">
                {t('studio_workspace.start_app_help', 'Describe who will use the app and what they need to do. The assistant can design screens, connect data and write the logic behind each action.')}
            </span>
            <button type="button" onClick={onCompose}
                className="my-2 inline-flex items-center gap-2 rounded-lg bg-[var(--text-primary)] px-4 py-2 text-sm font-medium text-[var(--bg-primary)] hover:opacity-90">
                <ArrowUpLeft size={16} aria-hidden />
                {t('studio_workspace.start_request', 'Go to your request')}
            </button>
            <span className="mt-1 text-xs text-[var(--text-secondary)]">
                {t('studio_workspace.start_by_hand', 'Or drag a component here to start by hand')}
            </span>
        </div>
    );
}
