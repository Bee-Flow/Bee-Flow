import {
    Handle as VueHandle,
    Panel as VuePanel,
    VueFlow,
    useVueFlow,
    type Edge,
    type EdgeChange,
    type EdgeMouseEvent,
    type EdgeProps,
    type FlowEvents,
    type Node,
    type NodeChange,
    type NodeDragEvent,
    type NodeMouseEvent,
    type NodeProps,
    type VueFlowStore,
} from '@vue-flow/core'
import { MiniMap as VueMiniMap } from '@vue-flow/minimap'
import { NodeResizer as VueNodeResizer, type OnResizeStart } from '@vue-flow/node-resizer'
import { defineComponent, h, provide, watch, type Component, type Slots } from 'vue'
import { h as renderComponent } from '../index.ts'
import {
    flowApi,
    flowKey,
    toNode,
    type FinalConnectionState,
    type FitViewOptions,
    type InternalNode,
} from './flowStore.ts'
import './xyflow-react.css'

export {
    BaseEdge,
    EdgeLabelRenderer,
    MarkerType,
    Position,
    getSmoothStepPath,
    type Connection,
    type Edge,
    type Node,
    type NodeChange,
    type XYPosition,
} from '@vue-flow/core'
export { Background } from '@vue-flow/background'
export { Controls } from '@vue-flow/controls'
export {
    ReactFlowProvider,
    useNodesInitialized,
    useReactFlow,
    useStore,
    useStoreApi,
    useViewport,
    type FinalConnectionState,
    type FitViewOptions,
    type InternalNode,
    type ReactFlowInstance,
    type ReactFlowState,
} from './flowStore.ts'

type Attrs = Record<string, unknown>
type InputNode = Node & { parentId?: string; className?: string }
type InputEdge = Edge & { className?: string }
type NodeHandler = (event: NodeMouseEvent['event'], node: InternalNode, nodes?: InternalNode[]) => void
type EdgeHandler = (event: EdgeMouseEvent['event'], edge: Edge) => void
type MoveHandler = (event: Event | null, viewport: FlowEvents['move']['flowTransform']) => void

export interface ReactFlowProps extends Attrs {
    nodes?: InputNode[]
    edges?: InputEdge[]
    nodeTypes?: Record<string, Component>
    edgeTypes?: Record<string, Component>
    fitViewOptions?: FitViewOptions
    proOptions?: { hideAttribution?: boolean }
    onSelectionChange?: (selection: { nodes: InternalNode[]; edges: Edge[] }) => void
    onConnect?: (connection: FlowEvents['connect']) => void
    onConnectStart?: (event: FlowEvents['connectStart']['event'], state: FlowEvents['connectStart']) => void
    onConnectEnd?: (event: Event, state: FinalConnectionState) => void
    onNodesChange?: (changes: NodeChange[]) => void
    onEdgesChange?: (changes: EdgeChange[]) => void
    onNodesDelete?: (nodes: Node[]) => void
    onEdgesDelete?: (edges: Edge[]) => void
    onInit?: (api: ReturnType<typeof flowApi>) => void
    onMove?: MoveHandler
    onMoveStart?: MoveHandler
    onMoveEnd?: MoveHandler
    onNodeClick?: NodeHandler
    onNodeDoubleClick?: NodeHandler
    onNodeDragStart?: NodeHandler
    onNodeDrag?: NodeHandler
    onNodeDragStop?: NodeHandler
    onNodeContextMenu?: NodeHandler
    onEdgeClick?: EdgeHandler
    onEdgeDoubleClick?: EdgeHandler
    onEdgeContextMenu?: EdgeHandler
}

export const Panel = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs, slots }) {
        return () =>
            h(VuePanel, { position: 'top-left', ...attrs, class: [attrs.class, 'react-flow__panel'] }, slots)
    },
})

export const Handle = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs, slots }) {
        return () => {
            const { isConnectable, ...rest } = attrs
            return h(
                VueHandle,
                {
                    ...rest,
                    ...(isConnectable === false && { connectable: false }),
                    class: [attrs.class, 'react-flow__handle'],
                },
                slots,
            )
        }
    },
})

export const MiniMap = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
        return () => {
            const { bgColor, style, ...rest } = attrs
            return h(VueMiniMap, {
                ...rest,
                class: [attrs.class, 'react-flow__panel'],
                style: [{ backgroundColor: bgColor }, style],
            })
        }
    },
})

function resizeEvent(handler: unknown) {
    if (typeof handler === 'function')
        return ({ event, params }: OnResizeStart) => handler(event.sourceEvent ?? event, params)
}

export const NodeResizer = defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
        return () => {
            const { onResizeStart, onResize, onResizeEnd, ...props } = attrs
            return h(VueNodeResizer, {
                ...props,
                onResizeStart: resizeEvent(onResizeStart),
                onResize: resizeEvent(onResize),
                onResizeEnd: resizeEvent(onResizeEnd),
            })
        }
    },
})

type Change<T> =
    | Exclude<NodeChange, { type: 'add' | 'position' | 'dimensions' }>
    | { type: 'add'; index?: number; item: T }
    | { type: 'replace'; id: string; item: T }
    | { type: 'position'; id: string; position?: Node['position']; dragging?: boolean }
    | (Extract<NodeChange, { type: 'dimensions' }> & { setAttributes?: boolean | 'width' | 'height' })

function changedNode<T>(node: T, change: Exclude<Change<T>, { type: 'add' | 'remove' }>): T {
    if (change.type === 'replace') return change.item
    if (change.type === 'select') return { ...node, selected: change.selected }
    if (change.type === 'position')
        return {
            ...node,
            ...(change.position && { position: change.position }),
            ...(change.dragging !== undefined && { dragging: change.dragging }),
        }
    const { dimensions, resizing, setAttributes, updateStyle } = change
    const size = setAttributes === true || updateStyle
    return {
        ...node,
        ...(dimensions && { measured: dimensions }),
        ...(resizing !== undefined && { resizing }),
        ...(dimensions && (size || setAttributes === 'width') && { width: dimensions.width }),
        ...(dimensions && (size || setAttributes === 'height') && { height: dimensions.height }),
    }
}

// Return new application nodes without leaking Vue Flow's mutable internal fields.
export function applyNodeChanges<T extends { id: string }>(changes: Change<T>[], nodes: T[]): T[] {
    let result = [...nodes]
    for (const change of changes) {
        if (change.type === 'add') result.splice(change.index ?? result.length, 0, change.item)
        else if (change.type === 'remove') result = result.filter((node) => node.id !== change.id)
        else result = result.map((node) => (node.id === change.id ? changedNode(node, change) : node))
    }
    return result
}

function watchCanvas(flow: VueFlowStore, props: ReactFlowProps) {
    let fitted = false
    watch(
        () => flow.areNodesInitialized.value && flow.dimensions.value.width > 0 && flow.dimensions.value.height > 0,
        (ready) => {
            if (!ready || !props.fitView || fitted) return
            fitted = true
            void flowApi(flow).fitView(props.fitViewOptions)
        },
        { flush: 'post', immediate: true },
    )
    watch(
        () =>
            JSON.stringify([
                flow.getSelectedNodes.value.map((node) => node.id),
                flow.getSelectedEdges.value.map((edge) => edge.id),
            ]),
        () =>
            props.onSelectionChange?.({
                nodes: flow.getSelectedNodes.value.map((node) => toNode(node)),
                edges: flow.getSelectedEdges.value,
            }),
    )
}

function customSlots({ nodeTypes, edgeTypes, proOptions }: ReactFlowProps, slots: Slots) {
    const output: Record<string, unknown> = { default: slots.default }
    if (proOptions?.hideAttribution) output.attribution = () => null
    for (const [type, view] of Object.entries(nodeTypes ?? {})) {
        output['node-' + type] = (node: NodeProps) =>
            renderComponent(view, {
                ...node,
                width: node.dimensions.width,
                height: node.dimensions.height,
                positionAbsoluteX: node.position.x,
                positionAbsoluteY: node.position.y,
                parentId: node.parentNodeId,
                isConnectable: node.connectable,
            })
    }
    for (const [type, view] of Object.entries(edgeTypes ?? {})) {
        output['edge-' + type] = (edge: EdgeProps) => renderComponent(view, { ...edge })
    }
    return output
}

const nodeEvent = (handler?: NodeHandler) =>
    handler &&
    (({ event, node, nodes }: NodeMouseEvent & Partial<NodeDragEvent>) =>
        handler(
            event,
            toNode(node),
            nodes?.map((item) => toNode(item)),
        ))
const edgeEvent = (handler?: EdgeHandler) => handler && (({ event, edge }: EdgeMouseEvent) => handler(event, edge))
const moveEvent = (handler?: MoveHandler) =>
    handler &&
    (({ event, flowTransform }: FlowEvents['move']) =>
        handler('sourceEvent' in event ? (event.sourceEvent ?? null) : event, flowTransform))

function canvasEvents(props: ReactFlowProps, flow: VueFlowStore) {
    const api = flowApi(flow)
    let connection: FinalConnectionState = { isValid: false }
    return {
        onInit: () => props.onInit?.(api),
        onNodesChange(changes: NodeChange[]) {
            const removed = changes.flatMap((change) => {
                if (change.type !== 'remove') return []
                return toNode(flow.findNode(change.id)) ?? props.nodes?.find((node) => node.id === change.id) ?? []
            })
            if (removed.length) props.onNodesDelete?.(removed)
            props.onNodesChange?.(changes)
        },
        onEdgesChange(changes: EdgeChange[]) {
            const removed = changes.flatMap((change) => {
                if (change.type !== 'remove') return []
                return flow.findEdge(change.id) ?? props.edges?.find((edge) => edge.id === change.id) ?? []
            })
            if (removed.length) props.onEdgesDelete?.(removed)
            props.onEdgesChange?.(changes)
        },
        onConnectStart({ event, nodeId, handleId, handleType }: FlowEvents['connectStart']) {
            connection = {
                isValid: false,
                fromNode: nodeId ? api.getNode(nodeId) : undefined,
                fromHandle: { id: handleId },
            }
            props.onConnectStart?.(event, { nodeId, handleId, handleType })
        },
        onConnect(link: FlowEvents['connect']) {
            connection.isValid = true
            props.onConnect?.(link)
        },
        onConnectEnd(event: FlowEvents['connectEnd']) {
            if (event) props.onConnectEnd?.(event, connection)
            connection = { isValid: false }
        },
    }
}

function canvasProps(props: ReactFlowProps) {
    const {
        class: cssClass,
        nodes,
        edges,
        nodeTypes,
        edgeTypes,
        fitView,
        fitViewOptions,
        proOptions,
        onSelectionChange,
        onNodesDelete,
        onEdgesDelete,
        selectionOnDrag,
        deleteKeyCode,
        ...rest
    } = props
    return {
        ...rest,
        class: ['react-flow react-flow__renderer', cssClass],
        nodes: nodes?.map((node) => ({
            ...node,
            parentNode: node.parentId ?? node.parentNode,
            position: { ...node.position },
            class: ['react-flow__node', node.class, node.className],
        })),
        edges: edges?.map((edge) => ({ ...edge, class: ['react-flow__edge', edge.class, edge.className] })),
        ...(selectionOnDrag ? { selectionKeyCode: true } : {}),
        deleteKeyCode: deleteKeyCode ?? null,
        onNodeClick: nodeEvent(props.onNodeClick),
        onNodeDoubleClick: nodeEvent(props.onNodeDoubleClick),
        onNodeDragStart: nodeEvent(props.onNodeDragStart),
        onNodeDrag: nodeEvent(props.onNodeDrag),
        onNodeDragStop: nodeEvent(props.onNodeDragStop),
        onNodeContextMenu: nodeEvent(props.onNodeContextMenu),
        onEdgeClick: edgeEvent(props.onEdgeClick),
        onEdgeDoubleClick: edgeEvent(props.onEdgeDoubleClick),
        onEdgeContextMenu: edgeEvent(props.onEdgeContextMenu),
        onMove: moveEvent(props.onMove),
        onMoveStart: moveEvent(props.onMoveStart),
        onMoveEnd: moveEvent(props.onMoveEnd),
    } as Attrs
}

export const ReactFlow = defineComponent({
    inheritAttrs: false,
    setup: function FlowCanvas(_, { attrs, slots }) {
        const flow = useVueFlow()
        provide(flowKey, flow)
        const props = attrs as ReactFlowProps
        watchCanvas(flow, props)
        const events = canvasEvents(props, flow)
        return () => h(VueFlow, { ...canvasProps(props), ...events }, customSlots(props, slots))
    },
})
