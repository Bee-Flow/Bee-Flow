import { component, createContext, h, useContext, useMemo, useId } from '../index.ts'
import type { ReactNode } from '../index.ts'
import { useDraggable, useDroppable } from './dnd-kit-core.ts'
import type { ClientRect, KeyboardCoordinateGetter, UniqueIdentifier } from './dnd-kit-core.ts'
import type { Coordinates, Transform } from './dnd-kit-utilities.ts'

type Axis = 'x' | 'y' | 'both'
export const verticalListSortingStrategy = 'y' as const
export const horizontalListSortingStrategy = 'x' as const
export const rectSortingStrategy = 'both' as const

export function arrayMove<T>(items: T[], from: number, to: number): T[] {
    const result = items.slice()
    const source = from < 0 ? items.length + from : from
    if (source < 0 || source >= items.length) return result
    const destination = to < 0 ? items.length + to : to
    result.splice(destination, 0, ...result.splice(source, 1))
    return result
}

interface Group {
    id: string
    items: UniqueIdentifier[]
    strategy: Axis
    disabled: boolean
}
const Sortables = createContext<Group | null>(null)
export const SortableContext = component(
    (props: {
        id?: string
        items: (UniqueIdentifier | { id: UniqueIdentifier })[]
        strategy?: Axis
        disabled?: boolean
        children?: ReactNode
    }) => {
        const generated = useId()
        const items = props.items.map((item) => (typeof item === 'object' ? item.id : item))
        return h(
            Sortables.Provider,
            {
                value: {
                    id: props.id ?? generated,
                    items,
                    strategy: props.strategy ?? 'both',
                    disabled: !!props.disabled,
                },
            },
            props.children,
        )
    },
)

export function useSortable(options: {
    id: UniqueIdentifier
    disabled?: boolean | { draggable?: boolean; droppable?: boolean }
    data?: Record<string, unknown>
}) {
    const group = useContext(Sortables)
    const { id, disabled, data } = options
    const index = group?.items.indexOf(id) ?? -1
    const sortable = group
        ? { containerId: group.id, index, items: group.items, strategy: group.strategy }
        : undefined
    const drag = useDraggable({
        id,
        data: { ...data, sortable },
        disabled: group?.disabled || (typeof disabled === 'object' ? disabled.draggable : disabled),
    })
    const drop = useDroppable({
        id,
        data: { ...data, sortable },
        disabled: group?.disabled || (typeof disabled === 'object' ? disabled.droppable : disabled),
    })
    const setDrag = drag.setNodeRef,
        setDrop = drop.setNodeRef
    const setNodeRef = useMemo(
        () => (node: HTMLElement | null) => {
            setDrag(node)
            setDrop(node)
        },
        [setDrag, setDrop],
    )
    const transform = lockAxis(drag.transform, group?.strategy)
    function lockAxis(transform: Transform | null, strategy?: Axis) {
        if (transform && strategy !== 'both') {
            transform = {
                ...transform,
                x: strategy === 'y' ? 0 : transform.x,
                y: strategy === 'x' ? 0 : transform.y,
            }
        }
        return transform
    }
    return {
        ...drag,
        ...drop,
        setNodeRef,
        transform,
        index,
        transition: drag.isDragging ? undefined : 'transform 180ms ease',
        isSorting: !!drag.active,
        setDraggableNodeRef: drag.setNodeRef,
        setDroppableNodeRef: drop.setNodeRef,
    }
}

function center(rect: ClientRect): Coordinates {
    return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
}

type Context = Parameters<KeyboardCoordinateGetter>[1]['context']

function nextInList({ active, over, droppableContainers }: Context, axis: 'x' | 'y', direction: number) {
    const group = active.data.current?.sortable
    if (!group || group.strategy !== axis) return
    const from = over?.data.current?.sortable?.index ?? group.index
    const target = droppableContainers.get(group.items[from + direction])
    if (target?.disabled || !target?.rect.current) return
    return center(target.rect.current)
}
function nearest({ active, over, droppableContainers }: Context, axis: 'x' | 'y', direction: number) {
    const transverse = axis === 'x' ? 'y' : 'x'
    const current = center(over?.rect ?? active.rect.current.translated)
    let next: Coordinates | undefined
    let best = Infinity
    for (const candidate of droppableContainers.values()) {
        if (candidate.disabled || !candidate.rect.current || candidate.id === (over?.id ?? active.id)) continue
        const rect = candidate.rect.current
        if (!rect.width || !rect.height) continue
        const position = center(rect)
        const advance = (position[axis] - current[axis]) * direction
        if (advance <= 0) continue
        const score = advance + 2 * Math.abs(position[transverse] - current[transverse])
        if (score < best) {
            best = score
            next = position
        }
    }

    return next
}
export const sortableKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context, currentCoordinates }) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft'].includes(event.code)) return
    const axis = event.code === 'ArrowLeft' || event.code === 'ArrowRight' ? 'x' : 'y'
    const direction = event.code === 'ArrowLeft' || event.code === 'ArrowUp' ? -1 : 1
    const next = nextInList(context, axis, direction) ?? nearest(context, axis, direction)
    if (!next) return
    const translated = center(context.active.rect.current.translated)
    return { x: currentCoordinates.x + next.x - translated.x, y: currentCoordinates.y + next.y - translated.y }
}
