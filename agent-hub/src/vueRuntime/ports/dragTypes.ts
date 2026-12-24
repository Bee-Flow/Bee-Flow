import type { ReactNode } from '../index.ts'
import type { Coordinates } from './dnd-kit-utilities.ts'
export type RectMap = Map<UniqueIdentifier, ClientRect>
export type UniqueIdentifier = string | number
export type ClientRect = Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom' | 'width' | 'height'>
type Metadata = Record<string, unknown> & {
    sortable?: { containerId: string; index: number; items: UniqueIdentifier[]; strategy: string }
}
type Data = { current: Metadata | undefined }
export type Source = { id: UniqueIdentifier; data?: Metadata; disabled?: boolean }
export interface Active {
    id: UniqueIdentifier
    data: Data
    rect: { current: { initial: ClientRect; translated: ClientRect } }
}
export interface DroppableContainer {
    id: UniqueIdentifier
    node: { current: HTMLElement | null }
    data: Data
    disabled: boolean
    rect: { current: ClientRect | null }
}
interface Over {
    id: UniqueIdentifier
    data: Data
    rect: ClientRect
    disabled: boolean
}
export interface DragEndEvent {
    active: Active
    over: Over | null
    delta: Coordinates
    activatorEvent: Event
    collisions: Collision[] | null
}
export type DragStartEvent = DragEndEvent
export type DragMoveEvent = DragEndEvent
export type DragOverEvent = DragEndEvent
export type DragCancelEvent = DragEndEvent
export type DraggableSyntheticListeners = Record<string, (event: Event) => void>
interface Collision {
    id: UniqueIdentifier
    data: { droppableContainer: DroppableContainer; value: number }
}
interface CollisionArgs {
    active: Active
    collisionRect: ClientRect
    droppableRects: RectMap
    droppableContainers: DroppableContainer[]
    pointerCoordinates: Coordinates | null
}
export type CollisionDetection = (args: CollisionArgs) => Collision[]

const center = (rect: ClientRect): Coordinates => ({
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
})
const distance = (a: Coordinates, b: Coordinates) => Math.hypot(a.x - b.x, a.y - b.y)
const collisionScorer =
    (score: (rect: ClientRect, args: CollisionArgs) => number | undefined): CollisionDetection =>
    (args) =>
        args.droppableContainers
            .flatMap((container) => {
                const rect = args.droppableRects.get(container.id)
                if (!rect || rect.width <= 0 || rect.height <= 0) return []
                const value = score(rect, args)
                return value === undefined
                    ? []
                    : [{ id: container.id, data: { droppableContainer: container, value } }]
            })
            .sort((a, b) => a.data.value - b.data.value)

export const closestCenter = collisionScorer((rect, { collisionRect }) =>
    distance(center(rect), center(collisionRect)),
)
const corners = (rect: ClientRect): Coordinates[] => [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.left, y: rect.bottom },
    { x: rect.right, y: rect.bottom },
]
export const closestCorners = collisionScorer((rect, { collisionRect }) => {
    const activeCorners = corners(collisionRect)
    return corners(rect).reduce((sum, point, index) => sum + distance(point, activeCorners[index]), 0) / 4
})
export const pointerWithin = collisionScorer((rect, { pointerCoordinates: point }) =>
    point && point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
        ? corners(rect).reduce((sum, corner) => sum + distance(point, corner), 0) / 4
        : undefined,
)
export const rectIntersection = collisionScorer((rect, { collisionRect: other }) => {
    const width = Math.min(rect.right, other.right) - Math.max(rect.left, other.left)
    const height = Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top)
    if (width <= 0 || height <= 0) return
    const area = width * height
    return -(area / (rect.width * rect.height + other.width * other.height - area))
})

export type KeyboardCoordinateGetter = (
    event: KeyboardEvent,
    options: {
        currentCoordinates: Coordinates
        context: {
            active: Active
            over: Over | null
            droppableContainers: Map<UniqueIdentifier, DroppableContainer>
        }
    },
) => Coordinates | undefined

export const PointerSensor = Symbol('pointer')
export const MouseSensor = Symbol('mouse')
export const TouchSensor = Symbol('touch')
export const KeyboardSensor = Symbol('keyboard')
interface SensorOptions {
    activationConstraint?: { distance?: number; delay?: number; tolerance?: number }
    coordinateGetter?: KeyboardCoordinateGetter
}
export interface Sensor {
    sensor: symbol
    options: SensorOptions
}
export function useSensor(sensor: symbol, options: SensorOptions = {}): Sensor {
    return { sensor, options }
}
export function useSensors(...sensors: (Sensor | undefined)[]): Sensor[] {
    return sensors.filter((sensor): sensor is Sensor => !!sensor)
}

export type Lifecycle = 'onDragStart' | 'onDragMove' | 'onDragOver' | 'onDragEnd' | 'onDragCancel'
export type Monitor = Partial<Record<Lifecycle, (event: DragEndEvent) => void>>
export interface Options extends Monitor {
    sensors?: Sensor[]
    collisionDetection?: CollisionDetection
    children?: ReactNode
}
export interface DragSource {
    node: HTMLElement
    activator: HTMLElement | null
    source: Source
}
