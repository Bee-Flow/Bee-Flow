import { shallowRef } from 'vue'
import {
    PointerSensor,
    KeyboardSensor,
    rectIntersection,
    type Active,
    type ClientRect,
    type DragSource,
    type DragEndEvent,
    type DroppableContainer,
    type Lifecycle,
    type Options,
    type RectMap,
    type Sensor,
    type UniqueIdentifier,
} from './dragTypes.ts'
import type { Coordinates } from './dnd-kit-utilities.ts'
const defaultSensors: Sensor[] = [
    { sensor: PointerSensor, options: { activationConstraint: { distance: 4 } } },
    { sensor: KeyboardSensor, options: {} },
]
const zero = { x: 0, y: 0 }
const handled = new WeakSet<Event>()

function position(rect: ClientRect, { x, y }: Coordinates): ClientRect {
    return {
        left: rect.left + x,
        right: rect.right + x,
        top: rect.top + y,
        bottom: rect.bottom + y,
        width: rect.width,
        height: rect.height,
    }
}

function pointerInput(event: Event) {
    const pointerEvent = event.type === 'pointerdown'
    const touchEvent = event.type === 'touchstart'
    const pressed = event as MouseEvent
    if ((!touchEvent && pressed.button !== 0) || (pointerEvent && (event as PointerEvent).isPrimary === false))
        return
    const touchId = touchEvent ? (event as TouchEvent).changedTouches[0]?.identifier : undefined
    const pointerId = pointerEvent ? (event as PointerEvent).pointerId : undefined
    const point = (next: Event): Coordinates | undefined => {
        if (pointerEvent && (next as PointerEvent).pointerId !== pointerId) return
        const input = touchEvent
            ? Array.from((next as TouchEvent).changedTouches).find((touch) => touch.identifier === touchId)
            : (next as MouseEvent)
        return input ? { x: input.clientX, y: input.clientY } : undefined
    }
    const first = point(event)
    if (!first) return
    const moveEvent = pointerEvent ? 'pointermove' : touchEvent ? 'touchmove' : 'mousemove'
    const endEvent = pointerEvent ? 'pointerup' : touchEvent ? 'touchend' : 'mouseup'

    return {
        first,
        point,
        moveEvent,
        endEvent,
        cancelEvent: pointerEvent ? 'pointercancel' : touchEvent ? 'touchcancel' : undefined,
    }
}

export class DragController {
    readonly containers = new Map<UniqueIdentifier, DroppableContainer>()
    readonly monitors = new Set<(name: Lifecycle, event: DragEndEvent) => void>()
    readonly snapshot = shallowRef<DragEndEvent | null>(null)
    readonly announcement = shallowRef('')
    private options: Options = {}
    private release: (() => void) | null = null
    private gesture: { node: HTMLElement; activator: HTMLElement | null; pointer: boolean } | null = null
    private collisionId: UniqueIdentifier | undefined

    configure(props: Options) {
        this.options = props
    }
    dispose = () => {
        this.release?.()
        this.release = null
    }
    sensor(type: symbol) {
        return (this.options.sensors ?? defaultSensors).find((sensor) => sensor.sensor === type)
    }
    emit(name: Lifecycle, event: DragEndEvent) {
        this.options[name]?.(event)
        for (const monitor of this.monitors) monitor(name, event)
    }

    measure(active: Active) {
        const rects: RectMap = new Map()
        for (const container of this.containers.values()) {
            container.rect.current = null
            if (container.disabled || !container.node.current?.isConnected) continue
            const rect =
                container.id === active.id
                    ? active.rect.current.initial
                    : container.node.current.getBoundingClientRect()
            container.rect.current = rect
            if (rect.width > 0 && rect.height > 0) rects.set(container.id, rect)
        }
        return rects
    }

    move(delta: Coordinates, pointerCoordinates: Coordinates | null) {
        const previous = this.snapshot.value
        if (!previous) return
        const { active } = previous
        const collisionRect = position(active.rect.current.initial, delta)
        active.rect.current.translated = collisionRect
        const droppableRects = this.measure(active)
        const collisions = (this.options.collisionDetection ?? rectIntersection)({
            active,
            collisionRect,
            droppableRects,
            droppableContainers: Array.from(this.containers.values()).filter((container) =>
                droppableRects.has(container.id),
            ),
            pointerCoordinates,
        })
        const hit = collisions[0]?.data.droppableContainer
        const over = hit?.rect.current
            ? { id: hit.id, rect: hit.rect.current, data: hit.data, disabled: hit.disabled }
            : null
        const event = { ...previous, delta, over, collisions }
        this.snapshot.value = event
        this.emit('onDragMove', event)
        if (this.collisionId !== over?.id) {
            this.collisionId = over?.id
            this.announcement.value = over ? `Over ${over.id}` : 'Outside the drop area'
            this.emit('onDragOver', event)
        }
    }

    start(origin: DragSource, event: Event, pointer: boolean) {
        const initial = origin.node.getBoundingClientRect()
        const active: Active = {
            id: origin.source.id,
            data: { current: origin.source.data },
            rect: { current: { initial, translated: initial } },
        }
        this.collisionId = undefined
        this.gesture = { node: origin.node, activator: origin.activator, pointer }
        const drag: DragEndEvent = { active, activatorEvent: event, delta: zero, over: null, collisions: null }
        this.snapshot.value = drag
        this.announcement.value = `Picked up ${active.id}`
        this.emit('onDragStart', drag)
    }

    finish(cancelled: boolean) {
        this.release?.()
        this.release = null
        const previous = this.snapshot.value
        const focus = this.gesture?.pointer === false ? this.gesture.activator : null
        this.gesture = null
        this.snapshot.value = null
        if (!previous) return
        this.announcement.value = cancelled ? 'Drag cancelled' : `Dropped ${previous.active.id}`
        if (focus?.isConnected) focus.focus({ preventScroll: true })
        this.emit(cancelled ? 'onDragCancel' : 'onDragEnd', previous)
    }

    pointer(origin: DragSource, event: Event, sensor: Sensor) {
        if (this.release || this.snapshot.value || handled.has(event)) return
        const doc = origin.node.ownerDocument

        const input = pointerInput(event)
        if (!input) return
        const { point, first, moveEvent, endEvent, cancelEvent } = input
        handled.add(event)
        const keys = new AbortController()
        const { signal } = keys
        const { distance: threshold = 0, delay = 0, tolerance = 5 } = sensor.options.activationConstraint ?? {}
        let timer: ReturnType<typeof setTimeout> | undefined
        let timeoutActive = false
        this.release = () => {
            keys.abort()
            clearTimeout(timer)
        }
        const activate = () => {
            if (signal.aborted || this.snapshot.value) return
            this.start(origin, event, true)
        }
        if (delay)
            timer = setTimeout(() => {
                timeoutActive = true
                activate()
            }, delay)
        else if (!threshold) activate()

        doc.addEventListener(
            moveEvent,
            (next) => {
                const current = point(next)
                if (!current) return
                const delta = { x: current.x - first.x, y: current.y - first.y }
                const travelled = Math.hypot(delta.x, delta.y)
                if (!this.snapshot.value && delay && !timeoutActive && travelled > tolerance) {
                    this.finish(true)
                    return
                }
                if (!this.snapshot.value && !delay && travelled >= threshold) activate()
                if (this.snapshot.value) {
                    if (next.cancelable) next.preventDefault()
                    this.move(delta, current)
                }
            },
            { signal, passive: false, capture: true },
        )

        doc.addEventListener(
            endEvent,
            (next) => {
                if (!point(next)) return
                if (this.snapshot.value) {
                    const cancelClick = (click: Event) => {
                        click.preventDefault()
                        click.stopImmediatePropagation()
                    }
                    doc.addEventListener('click', cancelClick, { capture: true, once: true })
                    setTimeout(() => doc.removeEventListener('click', cancelClick, true), 0)
                }
                this.finish(false)
            },
            { signal, capture: true },
        )
        const cancel = () => this.finish(true)

        if (cancelEvent)
            doc.addEventListener(
                cancelEvent,
                (next) => {
                    if (point(next)) cancel()
                },
                { signal },
            )
        doc.defaultView?.addEventListener('blur', cancel, { signal })
        doc.addEventListener(
            'keydown',
            (key) => {
                if (key.code === 'Escape') cancel()
            },
            { signal },
        )
        doc.addEventListener('dragstart', (native) => native.preventDefault(), { signal })
    }

    keyboard(origin: DragSource, event: KeyboardEvent, sensor: Sensor) {
        if (
            event.target !== event.currentTarget ||
            this.release ||
            handled.has(event) ||
            !['Space', 'Enter'].includes(event.code) ||
            event.repeat
        )
            return
        handled.add(event)
        event.preventDefault()
        const originFocus = origin.activator ?? (event.currentTarget as HTMLElement)
        this.start({ ...origin, activator: originFocus }, event, false)
        const keys = new AbortController()
        this.release = () => keys.abort()

        origin.node.ownerDocument.defaultView?.addEventListener('blur', () => this.finish(true), {
            signal: keys.signal,
        })
        origin.node.ownerDocument.addEventListener(
            'keydown',
            (key) => {
                if (key.repeat && ['Space', 'Enter'].includes(key.code)) return
                if (['Escape', 'Space', 'Enter', 'Tab'].includes(key.code)) {
                    handled.add(key)
                    if (key.code !== 'Tab') key.preventDefault()
                    this.finish(key.code === 'Escape' || key.code === 'Tab')
                    return
                }
                const drag = this.snapshot.value
                if (!drag || !key.code.startsWith('Arrow')) return
                key.preventDefault()
                this.measure(drag.active)
                const context = { active: drag.active, over: drag.over, droppableContainers: this.containers }
                const delta = sensor.options.coordinateGetter
                    ? sensor.options.coordinateGetter(key, { currentCoordinates: drag.delta, context })
                    : {
                          x: drag.delta.x + (key.code === 'ArrowLeft' ? -25 : key.code === 'ArrowRight' ? 25 : 0),
                          y: drag.delta.y + (key.code === 'ArrowUp' ? -25 : key.code === 'ArrowDown' ? 25 : 0),
                      }
                if (delta) this.move(delta, null)
            },
            { signal: keys.signal, capture: true },
        )
    }
}
