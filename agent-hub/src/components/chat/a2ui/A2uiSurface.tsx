/**
 * One A2UI surface in a chat: a card the width of the message column, drawn from the `root` component down. The live
 * card (under the latest answer that changed it) holds the person's own edits (./localModel.ts, kept in
 * ./liveEdits.ts so they follow the card) and turns a button's event into their next message (./actions.ts). Without
 * `onReply` (a shared or read-only chat) its event buttons cannot be pressed; a `readOnly` card (an earlier version,
 * ./SurfaceVersions.tsx) takes no input at all.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { A2UI_LIMITS, countA2uiNodes, type A2uiComponent, type A2uiSurface } from '@shared/a2ui/index.mjs';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { a2uiReplyOf, buildA2uiAction, type A2uiReply } from './actions';
import { renderA2uiNode } from './A2uiNode';
import { RenderNodeContext } from './children';
import { useSurfaceEdits } from './liveEdits';
import { addEdit, effectiveModel } from './localModel';
import { A2uiEnvContext, type A2uiEnv, type NodeAt } from './renderEnv';
import './a2ui.css';

interface A2uiSurfaceProps {
    surface: A2uiSurface;
    /** The data-model paths the AI updated on this surface, in order (./conversation.ts). */
    updates: readonly string[];
    onReply?: ((reply: A2uiReply) => void) | null;
    /** A turn is running: buttons that send wait. */
    busy?: boolean;
    /** An earlier version: shown as it was, nothing can be entered or pressed. */
    readOnly?: boolean;
    /** Where the person's edits of the live card are kept (./liveEdits.ts); none for a read-only version. */
    editsKey?: string | null;
    /** The live card: an earlier answer's "updated later" link finds it by this. */
    live?: boolean;
    /** A quiet row at the bottom of the card (the version switcher). */
    footer?: ReactNode;
}

const ROOT_AT: NodeAt = Object.freeze({ scope: '', trail: Object.freeze([]) as readonly string[] });
const NO_EDITS: never[] = [];

export default function A2uiSurfaceView({ surface, updates, onReply = null, busy = false, readOnly = false, editsKey = null, live = false, footer }: A2uiSurfaceProps) {
    const { t, locale } = useTranslation();
    const [ownEdits, setEdits] = useSurfaceEdits(readOnly ? null : editsKey);
    const edits = readOnly ? NO_EDITS : ownEdits;
    const model = useMemo(() => effectiveModel(surface.dataModel, edits, updates), [surface.dataModel, edits, updates]);
    const seen = updates.length;
    const [tooLarge, setTooLarge] = useState(false);
    const setValue = useCallback((pointer: string, value: unknown) => {
        if (readOnly) return;
        setEdits(prev => addEdit(prev, { path: pointer, value, seen }));
    }, [seen, readOnly, setEdits]);
    const env = useMemo<A2uiEnv>(() => {
        const canSend = !!onReply && !busy && !readOnly;
        const sendEvent = (component: A2uiComponent, at: NodeAt) => {
            if (!canSend || !onReply) return;
            const ctx = { dataModel: model, scope: at.scope, index: at.index, locale };
            const built = buildA2uiAction(surface, model, component, ctx, new Date());
            // Too large for the chat to take: say so on the card, never a click that does nothing.
            setTooLarge(!!built && 'tooLarge' in built);
            if (built && 'action' in built) onReply(a2uiReplyOf(built.action));
        };
        return { surface, model, locale, setValue, canSend, sendEvent, readOnly };
    }, [surface, model, locale, setValue, onReply, busy, readOnly]);
    // A surface whose shared children or nested templates would draw more than the limit (one stored before the
    // server counted them) gets a note instead of freezing the chat every time it opens.
    const tooManyNodes = useMemo(
        () => countA2uiNodes(surface.components, model, A2UI_LIMITS.renderedNodes) > A2UI_LIMITS.renderedNodes,
        [surface.components, model],
    );
    const root = surface.components.root;
    if (!root) return null;
    return (
        <section
            aria-label={t('chat_a2ui.surface', 'Card from the AI')}
            data-testid="a2ui-surface"
            data-surface-id={surface.surfaceId}
            data-a2ui-live={live ? surface.surfaceId : undefined}
            data-read-only={readOnly || undefined}
            tabIndex={live ? -1 : undefined}
            className={cx(
                'a2ui-surface not-prose my-3 flex w-full min-w-0 max-w-full flex-col text-[var(--ui-text)]',
                'rounded-[var(--ui-radius-xl)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-5 shadow-sm',
                'scroll-mt-16 outline-offset-2 transition-[outline-color] duration-[var(--ui-motion-slow,400ms)]',
                'outline-2 outline-solid outline-transparent data-[flash=true]:outline-[color:var(--ui-focus)]',
                TEXT_MD,
            )}
        >
            {tooManyNodes ? (
                <p className="m-0 text-[var(--ui-text-muted)]">{t('chat_a2ui.too_large', 'This card is too large to show.')}</p>
            ) : (
                <A2uiEnvContext.Provider value={env}>
                    <RenderNodeContext.Provider value={renderA2uiNode}>
                        {renderA2uiNode('root', ROOT_AT)}
                    </RenderNodeContext.Provider>
                </A2uiEnvContext.Provider>
            )}
            {tooLarge && !tooManyNodes && (
                <p role="status" data-testid="a2ui-too-large" className={cx('mt-3 mb-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('chat_a2ui.action_too_large', 'This is too large to send from the card. Shorten it, or type your answer in the chat.')}
                </p>
            )}
            {footer}
        </section>
    );
}
