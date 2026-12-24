import { chartPart, config, number, read, type ChartProps, type ChartFrame } from './chartParts.ts'
function scale(values: number[], domain: unknown[], start: number, end: number, includeZero: boolean) {
    const extent = values.reduce(
        ([min, max], value) => [Math.min(min, value), Math.max(max, value)],
        includeZero || !values.length ? [0, 0] : [Infinity, -Infinity],
    )
    const resolve = (bound: unknown, fallback: number) =>
        number(typeof bound === 'function' ? bound(fallback) : bound) ?? fallback
    let min = resolve(domain[0], extent[0]!)
    let max = resolve(domain[1], extent[1]!)
    if (min === max) {
        min -= 1
        max += 1
    }
    const at = (value: number) => start + ((value - min) / (max - min)) * (end - start)
    const ticks = Array.from({ length: 5 }, (_, i) => Number((min + ((max - min) * i) / 4).toPrecision(5)))
    return { at, ticks, baseline: Math.max(min, Math.min(0, max)), min, max }
}

function axes(frame: ChartFrame) {
    const { props } = frame
    const xa = frame.pick('XAxis')
    const ya = frame.pick('YAxis')
    const rightAxis = frame.nodes
        .filter((node) => chartPart(node) === 'YAxis')
        .map(config)
        .find((axis) => axis.orientation === 'right')
    const horizontal = props.layout === 'vertical'
    const scatter = frame.kind === 'Scatter'
    const category = horizontal ? ya : xa
    const numeric = horizontal ? xa : ya
    const numberCategory = !horizontal && (scatter || xa.type === 'number')
    const labelKey = category.dataKey ?? (scatter ? 'x' : 'name')
    const label = (row: ChartProps, index: number) => read(row, labelKey) ?? index + 1
    return { xa, ya, rightAxis, horizontal, scatter, category, numeric, numberCategory, labelKey, label }
}
type Axes = ReturnType<typeof axes>
function bounds({ props, width, height, data }: ChartFrame, { horizontal, ya, xa, rightAxis }: Axes) {
    const margin = props.margin ?? {}
    const left = Math.max(2, (Object.keys(ya).length ? (number(ya.width) ?? 56) : 0) + (margin.left ?? 5))
    const top = margin.top ?? 7
    const right = Math.max(
        left + 1,
        width - (margin.right ?? 8) - (rightAxis ? (number(rightAxis.width) ?? 56) : 0),
    )
    const bottom = Math.max(top + 1, height - (margin.bottom ?? 5) - (Object.keys(xa).length ? 23 : 0))
    const gap = (horizontal ? bottom - top : right - left) / Math.max(data.length, 1)
    return { top, left, right, bottom, gap }
}

function seriesData(
    { series, data, nodes }: ChartFrame,
    { ya, scatter, labelKey, numberCategory, rightAxis, horizontal }: Axes,
) {
    const yValues: number[] = []
    const rightValues: number[] = []
    const xValues: number[] = []
    const stacks = new Map<string, number>()
    const plotted = series.map((node, slot) => {
        const kind = chartPart(node)
        const settings = config(node)
        const band = settings.stackId != null ? `stack:${settings.stackId}` : `series:${slot}`
        const rows: ChartProps[] = settings.data ?? data
        const keyName = settings.dataKey ?? (scatter ? (ya.dataKey ?? 'y') : undefined)
        const points = rows.map((row, i) => {
            const value = number(read(row, keyName))
            const x = number(read(row, labelKey))
            if (value === null || (numberCategory && x === null)) return null
            if (x !== null) xValues.push(x)
            const key = `${settings.yAxisId ?? ''}:${kind}:${band}:${i}:${value < 0}`
            const base = settings.stackId != null ? (stacks.get(key) ?? 0) : 0
            const end = base + value
            if (settings.stackId != null) stacks.set(key, end)
            const values = settings.yAxisId === rightAxis?.yAxisId && rightAxis ? rightValues : yValues
            values.push(end)
            if (settings.stackId != null || kind === 'Bar') values.push(base)
            return { row, i, value, x, base, end }
        })
        return { kind, settings, band, points, node, slot }
    })
    const refs = nodes.filter((node) => ['ReferenceLine', 'ReferenceArea'].includes(chartPart(node)))
    refs.forEach((node) => {
        const p = config(node)
        if (p.ifOverflow !== 'extendDomain') return
        const axis = horizontal ? 'x' : 'y'
        for (const candidate of [p[axis], p[axis + '1'], p[axis + '2']]) {
            const n = number(candidate)
            if (n !== null) yValues.push(n)
        }
    })
    const bars = [...new Set(plotted.filter((s) => s.kind === 'Bar').map((s) => s.band))]

    return { plotted, refs, bars, xValues, yValues, rightValues }
}
export function geometry(frame: ChartFrame) {
    const axis = axes(frame)
    const size = bounds(frame, axis)
    const rows = seriesData(frame, axis)
    const { horizontal, numeric, numberCategory, xa, rightAxis } = axis
    const { left, right, top, bottom, gap } = size
    const { bars, yValues, rightValues, xValues } = rows
    const valueScale = scale(
        yValues,
        numeric.domain ?? [],
        horizontal ? left : bottom,
        horizontal ? right : top,
        bars.length > 0,
    )
    const secondary = scale(rightValues, rightAxis?.domain ?? [], bottom, top, false)
    const numericX = scale(
        xValues,
        xa.domain ?? [],
        left + (bars.length ? gap / 2 : 0),
        right - (bars.length ? gap / 2 : 0),
        false,
    )
    const center = (i: number, x?: number | null) =>
        numberCategory ? numericX.at(x ?? 0) : (horizontal ? top : left) + (i + 0.5) * gap

    return { ...axis, ...size, ...rows, frame, valueScale, secondary, numericX, center }
}
export type Geometry = ReturnType<typeof geometry>
