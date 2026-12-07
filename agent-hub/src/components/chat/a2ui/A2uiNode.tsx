/**
 * One node of a surface's adjacency list, drawn by the renderer of its catalogue component. A child that has not
 * arrived (yet) draws nothing, as does an unknown component; a node that would contain itself, or lies deeper than
 * the core's depth limit, stops there.
 */
import { createElement, type ComponentType, type ReactNode } from 'react';
import { A2UI_LIMITS } from '@shared/a2ui/index.mjs';
import { A2uiButton } from './A2uiButton';
import { A2uiChart } from './chart';
import { A2uiChoicePicker } from './ChoicePicker';
import { A2uiAudio, A2uiDivider, A2uiIcon, A2uiImage, A2uiText, A2uiVideo } from './display';
import { A2uiAvatar, A2uiBadge, A2uiCallout, A2uiKeyValue, A2uiProgress, A2uiStat } from './figures';
import { A2uiCheckBox, A2uiDateTimeInput, A2uiSlider, A2uiTextField } from './inputs';
import { A2uiCard, A2uiColumn, A2uiList, A2uiModal, A2uiRow, A2uiTabs } from './layout';
import { A2uiHtmlFrame } from '../visual/HtmlFrame';
import { A2uiMcpApp } from '../visual/McpAppFrame';
import { ariaOf, weightClass, type NodeProps } from './nodeProps';
import { useA2uiEnv, type NodeAt } from './renderEnv';
import { A2uiTable } from './table';
import { A2uiTimeline } from './timeline';

const RENDERERS: Readonly<Record<string, ComponentType<NodeProps>>> = Object.freeze({
    Text: A2uiText,
    Image: A2uiImage,
    Icon: A2uiIcon,
    Video: A2uiVideo,
    AudioPlayer: A2uiAudio,
    Row: A2uiRow,
    Column: A2uiColumn,
    List: A2uiList,
    Card: A2uiCard,
    Tabs: A2uiTabs,
    Modal: A2uiModal,
    Divider: A2uiDivider,
    Button: A2uiButton,
    TextField: A2uiTextField,
    CheckBox: A2uiCheckBox,
    ChoicePicker: A2uiChoicePicker,
    Slider: A2uiSlider,
    DateTimeInput: A2uiDateTimeInput,
    // The Bee Flow catalogue's extras.
    Stat: A2uiStat,
    KeyValue: A2uiKeyValue,
    Badge: A2uiBadge,
    Callout: A2uiCallout,
    Progress: A2uiProgress,
    Avatar: A2uiAvatar,
    Table: A2uiTable,
    Chart: A2uiChart,
    Timeline: A2uiTimeline,
    // The Bee Flow catalogue's sandboxed frames (../visual/): a show_visual visual and an MCP App's View.
    HtmlFrame: A2uiHtmlFrame,
    McpApp: A2uiMcpApp,
});

function A2uiNode({ id, at }: { id: string; at: NodeAt }) {
    const env = useA2uiEnv();
    if (at.trail.includes(id) || at.trail.length >= A2UI_LIMITS.depth) return null;
    const component = Object.hasOwn(env.surface.components, id) ? env.surface.components[id] : undefined;
    if (!component || !Object.hasOwn(RENDERERS, component.component)) return null;
    const props: NodeProps = {
        c: component,
        at: { ...at, trail: [...at.trail, id] },
        shell: { aria: ariaOf(env, component, at), className: weightClass(component) },
    };
    return createElement(RENDERERS[component.component], props);
}

/** The node renderer the containers reach through context (./children.tsx). */
export function renderA2uiNode(id: string, at: NodeAt): ReactNode {
    return <A2uiNode id={id} at={at} />;
}
