/**
 * The `HtmlFrame` component of the Bee Flow catalogue: a visual the AI drew with show_visual (HTML and CSS, cleaned by
 * the server, server/core/conversation/visualHtml.mts), shown in a sandboxed frame (./VisualFrame.tsx) under a small
 * label that says the AI made it, so it cannot pass for the chat's own interface.
 *
 * The frame runs one script, the bridge (./bridgeScript.ts). What it posts is checked (./frameMessages.ts) and turned
 * into what a show_ui button does: an action becomes the person's next message (the surface's sendEvent, so a busy or
 * read-only chat sends nothing), a link opens through the chat's own rule (../a2ui/links.ts), the height sizes the
 * frame. At most one action per ACTION_GAP_MS and MAX_ACTIONS per frame.
 */
import { useMemo, useRef, useState } from 'react';
import type { A2uiComponent } from '@shared/a2ui/index.mjs';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { openA2uiUrl } from '../a2ui/links';
import type { NodeProps } from '../a2ui/nodeProps';
import { useA2uiEnv } from '../a2ui/renderEnv';
import { buildHtmlFrameDoc, randomToken } from './frameDocument';
import { readHostStyle } from './frameKit';
import { parseBridgeMessage, type BridgeMessage } from './frameMessages';
import { sandboxOrigin } from './sandboxConfig';
import VisualFrame from './VisualFrame';

const ACTION_GAP_MS = 600;
const MAX_ACTIONS = 20;
const START_HEIGHT = 120;

/** A frame's action as the Button a show_ui surface would have pressed. */
export function actionButton(id: string, m: Extract<BridgeMessage, { type: 'action' }>): A2uiComponent {
    const event: Record<string, unknown> = { name: m.name, context: m.context };
    if (m.message) event.userMessage = m.message;
    return { id, component: 'Button', action: { event } };
}

/** A gate that lets one action through per gap, and only so many in all. */
export function useActionGate() {
    const state = useRef({ last: 0, count: 0 });
    return () => {
        const now = Date.now();
        if (state.current.count >= MAX_ACTIONS || now - state.current.last < ACTION_GAP_MS) return false;
        state.current = { last: now, count: state.current.count + 1 };
        return true;
    };
}

export function A2uiHtmlFrame({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const { t } = useTranslation();
    const title = typeof c.title === 'string' && c.title.trim() ? c.title : t('rich_visuals.frame.untitled', 'Visual');
    const html = typeof c.html === 'string' ? c.html : '';
    const [height, setHeight] = useState(typeof c.height === 'number' && c.height > 0 ? c.height : START_HEIGHT);
    const [ids] = useState(() => ({ nonce: randomToken(), channel: randomToken() }));
    const mayAct = useActionGate();
    const doc = useMemo(() => buildHtmlFrameDoc({
        html,
        nonce: ids.nonce,
        channel: ids.channel,
        // The bridge posts to the chat itself; behind the sandbox proxy (an opaque origin) it cannot name it.
        targetOrigin: sandboxOrigin() ? '*' : window.location.origin,
        style: readHostStyle(),
    }), [html, ids]);

    const onMessage = (data: unknown) => {
        const m = parseBridgeMessage(data, ids.channel);
        if (!m) return;
        if (m.type === 'size') setHeight(Math.max(m.height, 24));
        else if (m.type === 'link') openA2uiUrl(m.href);
        else if (env.canSend && mayAct()) env.sendEvent(actionButton(c.id, m), at);
    };

    return (
        <figure {...shell.aria} data-testid="a2ui-html-frame" className={cx('m-0 flex min-w-0 flex-col gap-1.5', shell.className)}>
            <figcaption className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('rich_visuals.frame.ai_label', 'Visual by the AI')}
            </figcaption>
            <VisualFrame title={title} doc={doc} height={height} onMessage={onMessage} />
        </figure>
    );
}
