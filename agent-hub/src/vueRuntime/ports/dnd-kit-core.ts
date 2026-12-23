import { component, createContext, h, Fragment, useContext, useLayoutEffect, useMemo, useRef } from '../index.ts'
import type { ReactNode } from '../index.ts'
import type { Transform } from './dnd-kit-utilities.ts'

import { DragController } from './dragController.ts'
import {
    PointerSensor,
    MouseSensor,
    TouchSensor,
    KeyboardSensor,
    type Source,
    type Monitor,
    type Lifecycle,
    type Options,
    type DragEndEvent,
    type DroppableContainer,
    type DraggableSyntheticListeners,
} from './dragTypes.ts'
export * from './dragTypes.ts'
const createDnd = () => new DragController()
const Dnd = createContext<DragController | null>(null)
export const DndContext = component((props: Options) => {
    const controller = useMemo(createDnd, [])
    controller.configure(props)
    useLayoutEffect(() => controller.dispose, [controller])
    return h(
        Dnd.Provider,
        { value: controller },
        h(
            Fragment,
            null,
            props.children,
            h('span', { class: 'sr-only', role: 'status', 'aria-live': 'polite' }, controller.announcement.value),
        ),
    )
})

export function useDndMonitor(monitor: Monitor) {
    const controller = useContext(Dnd)

    useLayoutEffect(() => {
        if (!controller) return
        const notify = (name: Lifecycle, event: DragEndEvent) => monitor[name]?.(event)
        controller.monitors.add(notify)
        return () => {
            controller.monitors.delete(notify)
        }
    }, [controller, monitor])
}

function createEntry(id: Source['id']) {
    const entry: DroppableContainer = {
        id,
        node: { current: null },
        data: { current: undefined },
        disabled: false,
        rect: { current: null },
    }
    return {
        entry,
        configure(source: Source) {
            entry.data.current = source.data
            entry.disabled = !!source.disabled
        },
    }
}

export function useDroppable(source: Source) {
    const controller = useContext(Dnd)
    const binding = useMemo(() => createEntry(source.id), [source.id])
    binding.configure(source)
    const { entry } = binding
    const setNodeRef = useMemo(
        () => (node: HTMLElement | null) => {
            entry.node.current = node
        },
        [entry],
    )
    useLayoutEffect(() => {
        if (!controller) return
        controller.containers.set(entry.id, entry)
        return () => {
            if (controller.containers.get(entry.id) === entry) controller.containers.delete(entry.id)
        }
    }, [controller, entry])
    const drag = controller?.snapshot.value
    return {
        setNodeRef,
        isOver: drag?.over?.id === source.id,
        active: drag?.active ?? null,
        over: drag?.over ?? null,
        rect: entry.rect,
    }
}

function dragListeners(
    controller: DragController | null,
    disabled: boolean | undefined,
    activate: (type: symbol, event: Event) => void,
) {
    const listeners: DraggableSyntheticListeners = {}
    if (!disabled) {
        if (controller?.sensor(PointerSensor)) listeners.onPointerDown = (event) => activate(PointerSensor, event)
        if (controller?.sensor(MouseSensor)) listeners.onMouseDown = (event) => activate(MouseSensor, event)
        if (controller?.sensor(TouchSensor)) listeners.onTouchStart = (event) => activate(TouchSensor, event)
        if (controller?.sensor(KeyboardSensor)) listeners.onKeyDown = (event) => activate(KeyboardSensor, event)
    }
    return listeners
}
export function useDraggable(source: Source) {
    const controller = useContext(Dnd)
    const node = useRef<HTMLElement | null>(null)
    const activator = useRef<HTMLElement | null>(null)
    const refs = useMemo(
        () => ({
            setNodeRef: (element: HTMLElement | null) => {
                node.current = element
            },
            setActivatorNodeRef: (element: HTMLElement | null) => {
                activator.current = element
            },
        }),
        [],
    )
    const activate = (type: symbol, event: Event) => {
        const sensor = controller?.sensor(type)
        if (!controller || !sensor || !node.current || source.disabled) return
        const origin = { node: node.current, activator: activator.current, source }
        if (type === KeyboardSensor) controller.keyboard(origin, event as KeyboardEvent, sensor)
        else controller.pointer(origin, event, sensor)
    }
    const listeners = dragListeners(controller, source.disabled, activate)
    const drag = controller?.snapshot.value
    const isDragging = drag?.active.id === source.id
    const transform: Transform | null = isDragging && drag ? { ...drag.delta, scaleX: 1, scaleY: 1 } : null
    return {
        ...refs,
        node,
        activatorNode: activator,
        transform,
        isDragging,
        listeners,
        attributes: {
            role: 'button',
            tabIndex: source.disabled ? undefined : 0,
            'aria-disabled': !!source.disabled,
            'aria-pressed': isDragging || undefined,
        },
        active: drag?.active ?? null,
        over: drag?.over ?? null,
    }
}

export const DragOverlay = component(
    ({ children, className }: { children?: ReactNode; className?: string; dropAnimation?: unknown }) => {
        const controller = useContext(Dnd)
        const drag = controller?.snapshot.value
        if (!drag || !children) return null
        const rect = drag.active.rect.current.translated
        return h(
            'div',
            {
                className,
                'aria-hidden': 'true',
                style: {
                    position: 'fixed',
                    pointerEvents: 'none',
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    zIndex: 999,
                },
            },
            children,
        )
    },
)
