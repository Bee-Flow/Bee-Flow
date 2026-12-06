/**
 * One A2UI surface under the answer that created it: a card the width of the message column, drawn from the `root`
 * component down. It holds the person's own edits (./localModel.ts) and turns a button's event into their next
 * message (./actions.ts). Without `onReply` (a shared or read-only chat) its event buttons cannot be pressed.
 */
import { useCallback, useMemo, useState } from 'react';
import type { A2uiComponent, A2uiSurface } from '@shared/a2ui/index.mjs';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_MD } from '@/ui/cx';
import { a2uiReplyOf, buildA2uiAction, type A2uiReply } from './actions';
import { renderA2uiNode } from './A2uiNode';
import { RenderNodeContext } from './children';
import { addEdit, effectiveModel, type LocalEdit } from './localModel';
import { A2uiEnvContext, type A2uiEnv, type NodeAt } from './renderEnv';

interface A2uiSurfaceProps {
    surface: A2uiSurface;
    /** The data-model paths the AI updated on this surface, in order (./conversation.ts). */
    updates: readonly string[];
    onReply?: ((reply: A2uiReply) => void) | null;
    /** A turn is running: buttons that send wait. */
    busy?: boolean;
}

const ROOT_AT: NodeAt = Object.freeze({ scope: '', trail: Object.freeze([]) as readonly string[] });

export default function A2uiSurfaceView({ surface, updates, onReply = null, busy = false }: A2uiSurfaceProps) {
    const { t, locale } = useTranslation();
    const [edits, setEdits] = useState<LocalEdit[]>([]);
    const model = useMemo(() => effectiveModel(surface.dataModel, edits, updates), [surface.dataModel, edits, updates]);
    const seen = updates.length;
    const setValue = useCallback((pointer: string, value: unknown) => {
        setEdits(prev => addEdit(prev, { path: pointer, value, seen }));
    }, [seen]);
    const env = useMemo<A2uiEnv>(() => {
        const sendEvent = (component: A2uiComponent, at: NodeAt) => {
            if (!onReply || busy) return;
            const ctx = { dataModel: model, scope: at.scope, index: at.index, locale };
            const action = buildA2uiAction(surface, model, component, ctx, new Date());
            if (action) onReply(a2uiReplyOf(action));
        };
        return { surface, model, locale, setValue, canSend: !!onReply && !busy, sendEvent };
    }, [surface, model, locale, setValue, onReply, busy]);
    const root = surface.components.root;
    if (!root) return null;
    // A root Card is the outline already: no second one around it.
    const outlined = root.component !== 'Card';
    return (
        <section
            aria-label={t('chat_a2ui.surface', 'Card from the AI')}
            data-testid="a2ui-surface"
            data-surface-id={surface.surfaceId}
            className={cx(
                'not-prose my-3 flex w-full min-w-0 max-w-full flex-col text-[var(--ui-text)]',
                outlined && 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4',
                TEXT_MD,
            )}
        >
            <A2uiEnvContext.Provider value={env}>
                <RenderNodeContext.Provider value={renderA2uiNode}>
                    {renderA2uiNode('root', ROOT_AT)}
                </RenderNodeContext.Provider>
            </A2uiEnvContext.Provider>
        </section>
    );
}
