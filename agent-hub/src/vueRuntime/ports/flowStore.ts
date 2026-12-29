import {
    getRectOfNodes,
    useVueFlow,
    type FitViewParams,
    type GraphNode,
    type VueFlowStore,
    type XYPosition,
} from '@vue-flow/core'
import { defineComponent, inject, provide, type InjectionKey } from 'vue'
export const flowKey: InjectionKey<VueFlowStore> = Symbol('port diagram store')

export const ReactFlowProvider = defineComponent((_, { slots }) => {
    provide(flowKey, useVueFlow())
    return () => slots.default?.()
})

function useFlowStore() {
    const flow = inject(flowKey, null)
    if (!flow) throw new Error('Diagram hooks must be used within ReactFlowProvider.')
    return flow
}

export function toNode(node: GraphNode): InternalNode
export function toNode(node?: GraphNode): InternalNode | undefined
export function toNode(node?: GraphNode): InternalNode | undefined {
    if (!node) return undefined
    return {
        ...node,
        measured: node.dimensions,
        parentId: node.parentNode,
        internals: { positionAbsolute: node.computedPosition },
    }
}

export function useNodesInitialized() {
    const flow = useFlowStore()
    return flow.getNodes.value.length > 0 && flow.areNodesInitialized.value
}

export function useReactFlow() {
    const flow = useFlowStore()
    return flowApi(flow)
}

const flowApis = new WeakMap<VueFlowStore, ReturnType<typeof makeFlowApi>>()

export function flowApi(flow: VueFlowStore) {
    const existing = flowApis.get(flow)
    if (existing) return existing
    const api = makeFlowApi(flow)
    flowApis.set(flow, api)
    return api
}

function makeFlowApi(flow: VueFlowStore) {
    return {
        getNode: (id: string) => toNode(flow.findNode(id)),
        getNodes: () => flow.getNodes.value.map((node) => toNode(node)),
        getInternalNode: (id: string) => toNode(flow.findNode(id)),
        getEdges: () => [...flow.getEdges.value],
        getNodesBounds: (ids: (string | { id: string })[]) => {
            const nodes = ids.flatMap((item) => {
                const node = flow.findNode(typeof item === 'string' ? item : item.id)
                return node ? [node] : []
            })
            return nodes.length ? getRectOfNodes(nodes) : { x: 0, y: 0, width: 0, height: 0 }
        },
        getViewport: flow.getViewport,
        getZoom: () => flow.viewport.value.zoom,
        setViewport: flow.setViewport,
        setCenter: flow.setCenter,
        zoomTo: flow.zoomTo,
        zoomIn: flow.zoomIn,
        zoomOut: flow.zoomOut,
        fitView: (options: FitViewOptions = {}) => {
            const { nodes, ...rest } = options
            return flow.fitView({
                ...rest,
                nodes: nodes?.map((node) => (typeof node === 'string' ? node : node.id)),
            })
        },
        screenToFlowPosition: (position: XYPosition) => {
            const box = flow.vueFlowRef.value?.getBoundingClientRect()
            return flow.project(box ? { x: position.x - box.left, y: position.y - box.top } : position)
        },
        flowToScreenPosition: ({ x, y }: XYPosition) => {
            const box = flow.vueFlowRef.value?.getBoundingClientRect()
            const viewport = flow.viewport.value
            return {
                x: x * viewport.zoom + viewport.x + (box?.left ?? 0),
                y: y * viewport.zoom + viewport.y + (box?.top ?? 0),
            }
        },
    }
}

function snapshot(flow: VueFlowStore) {
    return {
        get nodeLookup() {
            return {
                get size() {
                    return flow.nodeLookup.value.size
                },
                get: (id: string) => toNode(flow.findNode(id)),
                *values() {
                    for (const node of flow.nodeLookup.value.values()) yield toNode(node)
                },
            }
        },
        get width() {
            return flow.dimensions.value.width
        },
        get height() {
            return flow.dimensions.value.height
        },
        get minZoom() {
            return flow.minZoom.value
        },
        get maxZoom() {
            return flow.maxZoom.value
        },
        get domNode() {
            return flow.vueFlowRef.value
        },
        get transform() {
            const { x, y, zoom } = flow.viewport.value
            return [x, y, zoom]
        },
        get userSelectionActive() {
            return flow.userSelectionActive.value
        },
    }
}

export type ReactFlowState = ReturnType<typeof snapshot>
export type ReactFlowInstance = ReturnType<typeof makeFlowApi>
export type FitViewOptions = Omit<FitViewParams, 'nodes'> & { nodes?: (string | { id: string })[] }
export type InternalNode = GraphNode & {
    measured: GraphNode['dimensions']
    parentId?: string
    internals: { positionAbsolute: GraphNode['computedPosition'] }
}
export type FinalConnectionState = {
    isValid: boolean
    fromNode?: InternalNode
    fromHandle?: { id: string | null }
}

export function useStore<T>(select: (state: ReactFlowState) => T) {
    return select(snapshot(useFlowStore()))
}

const flowStores = new WeakMap<VueFlowStore, { getState: () => ReactFlowState }>()

export function useStoreApi() {
    const flow = useFlowStore()
    const existing = flowStores.get(flow)
    if (existing) return existing
    const store = { getState: () => snapshot(flow) }
    flowStores.set(flow, store)
    return store
}

export function useViewport() {
    return useFlowStore().viewport.value
}
