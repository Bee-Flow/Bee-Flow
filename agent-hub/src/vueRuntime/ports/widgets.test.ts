import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, nextTick } from 'vue'
import { component, h } from '../index.ts'
import { BarChart, Bar, Tooltip, XAxis, YAxis, ReferenceLine, Cell, PieChart, Pie, Legend } from './recharts.ts'
import {
    ReactFlow,
    Handle,
    Panel,
    Position,
    ReactFlowProvider,
    useReactFlow,
    useStore,
    useNodesInitialized,
    applyNodeChanges,
} from './xyflow-react.ts'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from './dnd-kit-core.ts'
import {
    SortableContext,
    useSortable,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
} from './dnd-kit-sortable.ts'
import {
    rowPaginationFeature,
    createPaginatedRowModel,
    useTable,
    flexRender,
    tableFeatures,
    rowSelectionFeature,
} from './tanstack-react-table.ts'
import { useVirtualizer } from './tanstack-react-virtual.ts'

const root = document.createElement('div')
beforeEach(() => {
    document.body.appendChild(root)
})
afterEach(() => {
    render(null, root)
    root.remove()
})

it('preserves stacked bar domains, missing values, keyboard events and chart click payloads', async () => {
    const data = [
        { label: 'First', units: 3, other: 7 },
        { label: 'Last', units: null, other: -1 },
    ]
    const onClick = vi.fn()
    render(
        h(
            BarChart,
            { width: 500, height: 300, data, onClick },
            h(XAxis, { dataKey: 'label' }),
            h(YAxis, { width: 'auto' }),
            h(ReferenceLine, { y: 10, ifOverflow: 'extendDomain', label: { value: 'Target' } }),
            h(Bar, { dataKey: 'units', stackId: 0 }),
            h(Bar, { dataKey: 'other', stackId: 0 }),
            h(Tooltip, {}),
        ),
        root,
    )
    expect(root.querySelectorAll('.recharts-bar-rectangle path')).toHaveLength(3)
    expect(root.innerHTML).not.toContain('NaN')
    expect(root.textContent).toContain('Target')
    expect(root.querySelector('title')?.textContent).toContain('units: 3')
    const user = userEvent.setup()
    await user.tab()
    await user.keyboard('{Enter}')
    expect(onClick).toHaveBeenCalledWith(
        {
            activeTooltipIndex: 0,
            activeLabel: 'First',
            activePayload: [{ payload: data[0], dataKey: 'units' }],
            activeCoordinate: { x: 0, y: 0 },
        },
        expect.any(Event),
    )
})

it('renders individual pie colours and drilldown payloads', async () => {
    const data = [
        { title: 'Red', n: 1 },
        { title: 'Blue', n: 3 },
    ]
    const onClick = vi.fn()
    render(
        h(
            PieChart,
            {},
            h(Legend, {}),
            h(
                Pie,
                { data, dataKey: 'n', nameKey: 'title', onClick },
                h(Cell, { fill: 'red' }),
                h(Cell, { fill: 'blue' }),
            ),
        ),
        root,
    )
    const path = root.querySelector('path[fill="blue"]')!
    expect(root.querySelector('ul')?.textContent).toContain('Red')
    await userEvent.setup().click(path)
    expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ payload: data[1] }), 1, expect.any(Event))
})

it('keeps canvas positions and measurements for partial drag and resize changes', () => {
    const first = { id: 'a', position: { x: 1, y: 3 }, measured: { width: 10, height: 20 } }
    const next = { ...first, id: 'b' }
    const result = applyNodeChanges(
        [
            { type: 'position', id: 'a', dragging: false },
            { type: 'dimensions', id: 'a', resizing: false },
        ],
        [first, next],
    )
    expect(result[0]).toEqual({ ...first, dragging: false, resizing: false })
    expect(result[1]).toBe(next)
    expect(first).not.toHaveProperty('dragging')
})

it('provides a scoped empty graph and viewport before nodes mount', () => {
    const Inspector = component(function Inspector() {
        const api = useReactFlow()
        const count = useStore((state) => state.nodeLookup.size)
        const ready = useNodesInitialized()
        return h('span', {}, JSON.stringify([count, ready, api.getEdges(), api.getNodesBounds(['missing'])]))
    })
    render(h(ReactFlowProvider, {}, h(Inspector, {})), root)
    expect(JSON.parse(root.textContent!)).toEqual([0, false, [], { x: 0, y: 0, width: 0, height: 0 }])
})

function list() {
    const onDragEnd = vi.fn(),
        onDragCancel = vi.fn()
    const Item = component(function Item({ id }: { id: string }) {
        const { attributes, listeners, setNodeRef } = useSortable({ id })
        return h('button', { ref: setNodeRef, ...attributes, ...listeners }, id)
    })
    const List = component(function List() {
        const sensors = useSensors(
            useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
            useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
        )
        return h(
            DndContext,
            { sensors, onDragEnd, onDragCancel, collisionDetection: closestCenter },
            h(
                SortableContext,
                { items: ['first', 'last'], strategy: verticalListSortingStrategy },
                h(Item, { id: 'first' }),
                h(Item, { id: 'last' }),
            ),
        )
    })
    render(h(List, {}), root)
    const items = root.querySelectorAll('button')
    items.forEach((item, index) => (item.getBoundingClientRect = () => new DOMRect(0, index * 30, 40, 25)))
    return { items, onDragEnd, onDragCancel }
}

it('reorders from the keyboard, restores focus and cancels without a second drop', async () => {
    const { items, onDragEnd, onDragCancel } = list()
    const user = userEvent.setup()
    await user.tab()
    await user.keyboard('[Space][ArrowDown][Enter]')
    expect(onDragEnd).toHaveBeenCalledWith(
        expect.objectContaining({ over: expect.objectContaining({ id: 'last' }) }),
    )
    expect(document.activeElement).toBe(items[0])
    await user.keyboard('[Space][ArrowDown][Escape]')
    expect(onDragEnd).toHaveBeenCalledOnce()
    expect(onDragCancel).toHaveBeenCalledOnce()
})

it('ignores clicks under the drag threshold and measures pointer drops', async () => {
    const { items, onDragEnd } = list()
    const user = userEvent.setup()
    await user.click(items[0])
    expect(onDragEnd).not.toHaveBeenCalled()
    await user.pointer([
        { keys: '[MouseLeft>]', target: items[0], coords: { x: 3, y: 4 } },
        { target: items[1], coords: { x: 3, y: 34 } },
        '[/MouseLeft]',
    ])
    expect(onDragEnd).toHaveBeenCalledWith(
        expect.objectContaining({ over: expect.objectContaining({ id: 'last' }) }),
    )
})

it('reacts to table selection changes and renders custom column functions', async () => {
    const data = [{ value: 'Item' }]
    const features = tableFeatures({ rowSelectionFeature })
    const columns = [{ accessorKey: 'value' }]
    const template = (value: string) => h('b', {}, value)
    const Grid = component(function Grid() {
        const table = useTable({ data, columns, features })
        const row = table.getRowModel().rows[0]!
        return h(
            'button',
            { onClick: () => row.toggleSelected() },
            flexRender(template, row.original.value),
            String(row.getIsSelected()),
        )
    })
    render(h(Grid, {}), root)
    expect(root.textContent).toBe('Itemfalse')
    await userEvent.setup().click(root.querySelector('button')!)
    expect(root.textContent).toBe('Itemtrue')
})

it('updates virtual scroll height and disconnects its observer on unmount', async () => {
    const disconnect = vi.fn()
    const observe = () => disconnect
    const Rows = component(function Rows({ count }: { count: number }) {
        const virtual = useVirtualizer({
            count,
            getScrollElement: () => root,
            estimateSize: () => 20,
            observeElementRect: observe,
        })
        return h('span', {}, String(virtual.getTotalSize()))
    })
    render(h(Rows, { count: 100 }), root)
    await nextTick()
    expect(root.textContent).toBe('2000')
    render(h(Rows, { count: 50 }), root)
    await nextTick()
    expect(root.textContent).toBe('1000')
    render(null, root)
    expect(disconnect).toHaveBeenCalledOnce()
})

it('mounts a custom canvas node and its controls in the shared graph store', async () => {
    const nodes = [{ id: 'one', type: 'custom', position: { x: 12, y: 18 }, data: { name: 'First' } }]
    const Custom = component(function Custom({ data }: { data: { name: string } }) {
        return h(
            'span',
            {},
            data.name,
            h(Handle, { position: Position.Right, type: 'source', isConnectable: false }),
        )
    })
    const Overlay = component(function Overlay() {
        const count = useStore((state) => state.nodeLookup.size)
        return h(Panel, { position: 'top-right' }, String(count))
    })
    render(
        h(
            ReactFlowProvider,
            {},
            h(
                ReactFlow,
                { nodes, nodeTypes: { custom: Custom }, edges: [], style: { width: 500, height: 300 } },
                h(Overlay, {}),
            ),
        ),
        root,
    )
    await nextTick()
    expect(root.querySelector('.react-flow__panel')?.textContent).toBe('1')
    expect(root.querySelector('.react-flow__node')?.textContent).toBe('First')
    expect(root.querySelector('.react-flow__handle')).toBeTruthy()
})

it('accepts fresh controlled pagination state when the grid rerenders', async () => {
    const data = [{ value: 'First' }, { value: 'Last' }]
    const features = tableFeatures({ rowPaginationFeature, paginatedRowModel: createPaginatedRowModel() })
    const columns = [{ accessorKey: 'value' }]
    let renders = 0
    const Grid = component(function Grid({ pageIndex }: { pageIndex: number }) {
        if (++renders > 5) throw new Error('Unstable pagination')
        const table = useTable({ data, columns, features, state: { pagination: { pageIndex, pageSize: 1 } } })
        return h('span', {}, table.getRowModel().rows[0]?.original.value)
    })
    render(h(Grid, { pageIndex: 0 }), root)
    await nextTick()
    expect(root.textContent).toBe('First')
    render(h(Grid, { pageIndex: 1 }), root)
    await nextTick()
    expect(root.textContent).toBe('Last')
})
