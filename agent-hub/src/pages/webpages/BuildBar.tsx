import { Sparkles, Table, Workflow, X } from 'lucide-react';
import type React from 'react';
import SourcePicker from './SourcePicker';
import type { BuildSource } from './SourcePicker';
import useTranslation from '../../hooks/useTranslation';
import type { TranslateFn } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';

interface BuildBarProps {
    prompt: string;
    onPromptChange: (value: string) => void;
    sources?: BuildSource[];
    onSourcesChange?: (sources: BuildSource[]) => void;
    onBuild?: () => void;
    building?: boolean;
    inputRef?: React.Ref<HTMLTextAreaElement> | null;
}

/**
 * The one way to make a webpage: describe it, optionally pick the table or
 * automation it should read, and Bee builds it (the Toolbox's Webpages tab).
 *
 * There is no blank page and no name to type first: a name is the one thing
 * Bee can work out for itself, and an empty page only left the person to start
 * over in prose. The brief goes to `POST /api/webpages { prompt, sources }`,
 * which names the page and keeps the brief as its instructions; the page then
 * opens beside Bee's chat with the brief as its first message.
 *
 * Props
 *   prompt / onPromptChange   the brief (the caller owns it: an example fills the same box)
 *   sources / onSourcesChange [{ kind: 'datatable' | 'automation', id, name }]
 *   onBuild()                 build with the current prompt + sources
 *   building                  request in flight
 *   inputRef                  so a click on an example can focus the box it filled
 */
export default function BuildBar({
    prompt,
    onPromptChange,
    sources = [],
    onSourcesChange,
    onBuild,
    building = false,
    inputRef = null,
}: BuildBarProps) {
    const { t } = useTranslation();
    const canBuild = !!onBuild && !!prompt.trim() && !building;

    const submit = (e?: React.SyntheticEvent) => {
        e?.preventDefault();
        if (canBuild) onBuild();
    };

    return (
        <form
            onSubmit={submit}
            data-testid="webpages-build-bar"
            className="flex flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
        >
            <textarea
                ref={inputRef}
                rows={2}
                value={prompt}
                onChange={(e) => onPromptChange(e.target.value)}
                // Enter builds, Shift+Enter is a new line: the composer's rule everywhere else.
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }}
                disabled={building}
                aria-label={t('webpages.build.aria', 'Describe the page you want')}
                placeholder={t('toolbox.webpages.build.describe_placeholder', 'Describe the page… For example: a status page where customers enter their quote number and see how far along it is')}
                className={cx('w-full resize-none bg-transparent text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] outline-none disabled:opacity-60', TEXT_MD)}
            />
            <div className="flex flex-wrap items-center gap-2">
                <SourcePicker value={sources} onChange={onSourcesChange} disabled={building} />
                {sources.map(s => (
                    <SourceChip
                        key={`${s.kind}:${s.id}`}
                        source={s}
                        onRemove={() => onSourcesChange?.(sources.filter(x => !(x.kind === s.kind && x.id === s.id)))}
                        t={t}
                    />
                ))}
                <Button type="submit" variant="primary" size="sm" icon={Sparkles} busy={building} disabled={!canBuild} className="ml-auto">
                    {building ? t('webpages.build.building', 'Building…') : t('webpages.build.build', 'Build')}
                </Button>
            </div>
        </form>
    );
}

/** A picked source, said out loud: a source you cannot see is a source you cannot take back. */
function SourceChip({ source, onRemove, t }: { source: BuildSource; onRemove: () => void; t: TranslateFn }) {
    const Icon = source.kind === 'automation' ? Workflow : Table;
    return (
        <span data-testid="webpages-build-source" className={cx('inline-flex items-center gap-1 rounded-full border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] py-0.5 pl-2 pr-1 text-[var(--ui-text)]', TEXT_XS)}>
            <Icon className="size-3 text-[var(--ui-text-muted)]" aria-hidden="true" />
            {source.name || source.id}
            <button
                type="button"
                onClick={onRemove}
                aria-label={t('webpages.build.remove_source', 'Remove {name}', { name: source.name || source.id })}
                className={cx('grid size-4 place-items-center rounded-full text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]', FOCUS_RING)}
            >
                <X className="size-3" aria-hidden="true" />
            </button>
        </span>
    );
}
