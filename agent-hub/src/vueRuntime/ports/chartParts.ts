import { Fragment, isVNode, type VNode, type VNodeChild } from 'vue'
import { component, h } from '../index.ts'

export interface ChartContainer extends Record<string, unknown> {
    onClick?: (state: MouseHandlerDataParam, event: Event) => void
    width?: number
    height?: number
    margin?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>
    style?: Record<string, unknown>
}
export interface ChartProps extends Record<string, unknown> {
    tick?: false | { fill?: string; fontSize?: number }
    tickFormatter?: (value: unknown) => unknown
    formatter?: (value: unknown, name?: unknown, options?: unknown) => unknown
    labelFormatter?: (value: unknown) => unknown
    fill?: string
    stroke?: string
    height?: number
    width?: number | 'auto'
    data?: ChartProps[]
    domain?: unknown[]
    margin?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>
    barSize?: number
    maxBarSize?: number
    paddingAngle?: number
    label?: { value?: unknown; fontSize?: number; fill?: string } | ((item: ChartProps) => VNodeChild)
    style?: Record<string, unknown>
    wrapperStyle?: Record<string, unknown>
    onClick?: (row: ChartProps, index: number, event: Event) => void
    shape?: ((item: BarShapeProps) => VNodeChild) | object
    separator?: string
}
export type MouseHandlerDataParam = {
    activeTooltipIndex?: number
    activeLabel?: unknown
    activePayload?: { payload: unknown; dataKey?: unknown }[]
    activeCoordinate?: { x: number; y: number }
}
export type BarShapeProps = ChartProps & {
    x: number
    y: number
    width: number
    height: number
    payload: ChartProps
}

export const chartPart = (node: VNode) => (node.type as { name?: string }).name ?? ''
export const config = (node?: VNode): ChartProps => node?.props ?? {}
export function chartNodes(children: unknown): VNode[] {
    if (Array.isArray(children)) return children.flatMap(chartNodes)
    if (!isVNode(children)) return []
    if (children.type === Fragment) return chartNodes(children.children)
    return [children]
}
export const nested = (node: VNode) =>
    chartNodes(config(node).children ?? (node.children as { default?: () => unknown } | null)?.default?.())
export const read = (row: ChartProps, key: unknown) =>
    typeof key === 'function' ? key(row) : typeof key === 'string' || typeof key === 'number' ? row[key] : undefined
export function number(value: unknown): number | null {
    if (value == null || value === '') return null
    const n = Number(value)
    return Number.isFinite(n) ? n : null
}
const colors = ['#3b82f6', '#22c55e', '#f97316', '#14b8a6', '#eab308', '#ef4444']
export const color = (index: number) => colors[index % colors.length]!
export const text = (value: unknown) => String(value ?? '')
export const Rectangle = component(function Rectangle(props: BarShapeProps) {
    const { x, y, width, height, radius, fill, fillOpacity, stroke, strokeWidth, strokeOpacity } = props
    const corners = (Array.isArray(radius) ? radius : [radius, radius, radius, radius]).map((r) =>
        Math.max(0, Math.min(Number(r) || 0, width / 2, height / 2)),
    )
    const [a, b, c, d] = corners
    return h('path', {
        d: `M${x + a} ${y} H${x + width - b} Q${x + width} ${y} ${x + width} ${y + b} V${y + height - c} Q${x + width} ${y + height} ${x + width - c} ${y + height} H${x + d} Q${x} ${y + height} ${x} ${y + height - d} V${y + a} Q${x} ${y} ${x + a} ${y} Z`,
        fill,
        fillOpacity,
        stroke,
        strokeWidth,
        strokeOpacity,
    })
})
export interface ChartFrame {
    kind: string
    props: ChartContainer
    width: number
    height: number
    nodes: VNode[]
    series: VNode[]
    data: ChartProps[]
    pick: (kind: string) => ChartProps
    mark: (
        row: ChartProps,
        index: number,
        label: unknown,
        value: unknown,
        series: ChartProps,
    ) => Record<string, unknown>
    tag: (row: ChartProps, label: unknown, value: unknown, series: ChartProps) => VNode | null
}
export const rule = 'var(--border-default, #d1d5db)'
export const ink = 'var(--text-secondary, #4b5563)'
export const tickText = (axis: ChartProps, value: unknown, x: number, y: number, anchor = 'middle') =>
    h(
        'text',
        {
            x,
            y,
            class: 'recharts-cartesian-axis-tick recharts-cartesian-axis-tick-value',
            'text-anchor': anchor,
            fill: (axis.tick || {})?.fill ?? axis.stroke ?? ink,
            'font-size': (axis.tick || {})?.fontSize ?? axis.fontSize ?? 11,
        },
        text(axis.tickFormatter?.(value) ?? value),
    )
