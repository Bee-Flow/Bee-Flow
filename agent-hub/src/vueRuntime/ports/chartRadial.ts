import { h } from '../index.ts'
import {
    chartPart,
    color,
    config,
    nested,
    number,
    read,
    text,
    tickText,
    rule,
    ink,
    type ChartFrame,
    type ChartProps,
} from './chartParts.ts'
const projected = (value: unknown, length: number, fallback: number) =>
    typeof value === 'string' && value.endsWith('%')
        ? (Number.parseFloat(value) / 100) * length
        : (number(value) ?? fallback)
const turn = Math.PI * 2

function radar(frame: ChartFrame) {
    const { width, height, props, data, series } = frame
    const outer = projected(props.outerRadius, Math.min(width, height) / 2, Math.min(width, height) / 3)
    const center = [width / 2, height / 2]
    const point = (angle: number, radius: number) => [
        center[0]! + Math.sin(angle) * radius,
        center[1]! - Math.cos(angle) * radius,
    ]
    const polygon = (radii: number[]) =>
        radii.map((radius, i) => point((i * turn) / data.length, radius).join(',')).join(' ')
    const values = series.map((node) => data.map((row) => number(read(row, config(node).dataKey)) ?? 0))
    const max = Math.max(1, ...values.flat())
    const captions = frame.pick('PolarAngleAxis')
    const ticks = frame.pick('PolarRadiusAxis')
    const grid = frame.pick('PolarGrid')
    return [
        [0.25, 0.5, 0.75, 1].map((step) => [
            h('polygon', {
                points: polygon(data.map(() => step * outer)),
                stroke: grid.stroke ?? rule,
                fill: 'none',
            }),
            tickText(
                ticks,
                Number((max * step).toPrecision(3)),
                center[0]! + 3,
                center[1]! - outer * step,
                'start',
            ),
        ]),
        data.map((row, i) => {
            const angle = (i * turn) / data.length
            const [x, y] = point(angle, outer + 12)
            return tickText(captions, read(row, captions.dataKey), x!, y!)
        }),
        series.map((node, slot) => {
            const p = config(node)
            return h('polygon', {
                class: 'recharts-radar',
                points: polygon(values[slot]!.map((v) => Math.max(0, v / max) * outer)),
                fill: p.fill ?? color(slot),
                'fill-opacity': p.fillOpacity ?? 0.25,
                stroke: p.stroke ?? color(slot),
            })
        }),
    ]
}

function parts(frame: ChartFrame) {
    const { series, data } = frame
    const first = series[0]
    if (!first) return null
    const settings = config(first)
    const rows: ChartProps[] = settings.data ?? data
    const values = rows.map((row) => Math.max(0, number(read(row, settings.dataKey)) ?? 0))
    const cells = nested(first).filter((node) => chartPart(node) === 'Cell')
    const labels = nested(first).find((node) => chartPart(node) === 'LabelList')
    const labelProps = config(labels)
    const name = (row: ChartProps) => read(row, settings.nameKey ?? 'name')
    return { settings, rows, values, cells, labels, labelProps, name }
}
type Parts = NonNullable<ReturnType<typeof parts>>
function funnel(
    { width, height, mark, tag }: ChartFrame,
    { rows, values, name, settings, cells, labels, labelProps }: Parts,
) {
    const max = Math.max(1, ...values)
    const center = width * 0.43
    const unit = (height - 10) / Math.max(1, rows.length)
    return h(
        'g',
        { class: 'recharts-funnel-trapezoids' },
        rows.map((row, i) => {
            const current = (width * 0.36 * values[i]!) / max
            const next = (width * 0.36 * (values[i + 1] ?? values[i]! * 0.68)) / max
            const y = 5 + i * unit
            return h(
                'g',
                { key: i, ...mark(row, i, name(row), values[i], settings) },
                h('polygon', {
                    points: `${center - current},${y} ${center + current},${y} ${center + next},${y + unit - 2} ${center - next},${y + unit - 2}`,
                    fill: config(cells[i]).fill ?? color(i),
                }),
                tag(row, name(row), values[i], settings),
                labels &&
                    h(
                        'text',
                        {
                            x: center + (current + next) / 2 + 5,
                            y: y + unit / 2,
                            fill: ink,
                            'font-size': 11,
                            style: labelProps.style,
                        },
                        text(read(row, labelProps.dataKey) ?? name(row)),
                    ),
            )
        }),
    )
}

function pie({ width, height, mark, tag }: ChartFrame, { rows, values, name, settings, cells }: Parts) {
    const sum = values.reduce((a, b) => a + b, 0)
    if (!sum) return null
    const half = Math.min(width, height) / 2
    const outer = Math.max(0, projected(settings.outerRadius, half, half * 0.8))
    const inner = Math.min(outer, Math.max(0, projected(settings.innerRadius, half, 0)))
    const x = projected(settings.cx, width, width / 2)
    const y = projected(settings.cy, height, height / 2)
    const point = (angle: number, radius: number) =>
        [x + Math.sin(angle) * radius, y - Math.cos(angle) * radius].join(' ')
    let angle = 0
    return h(
        'g',
        { class: 'recharts-pie' },
        rows.map((row, i) => {
            const value = values[i]!
            if (!value) return null
            const fullAngle = (value / sum) * turn
            const pad = Math.min(fullAngle / 4, ((settings.paddingAngle ?? 0) * Math.PI) / 360)
            const start = angle + pad
            angle += fullAngle
            const end = Math.min(angle - pad, start + turn - 0.00001)
            const large = end - start > Math.PI ? 1 : 0
            const path =
                `M${point(start, outer)} A${outer} ${outer} 0 ${large} 1 ${point(end, outer)}` +
                (inner
                    ? ` L${point(end, inner)} A${inner} ${inner} 0 ${large} 0 ${point(start, inner)} Z`
                    : ` L${x} ${y} Z`)
            const [labelX, labelY] = point((start + end) / 2, outer + 9).split(' ')
            const caption = name(row)
            return h(
                'g',
                { key: i, ...mark(row, i, caption, value, settings) },
                h('path', {
                    d: path,
                    fill: config(cells[i]).fill ?? settings.fill ?? color(i),
                    stroke: settings.stroke,
                }),
                tag(row, caption, value, settings),
                settings.label &&
                    h(
                        'text',
                        {
                            x: labelX,
                            y: labelY,
                            'text-anchor': 'middle',
                            fill: ink,
                            'font-size':
                                (typeof settings.label === 'object' ? settings.label.fontSize : undefined) ?? 11,
                        },
                        text(
                            typeof settings.label === 'function'
                                ? settings.label({ value, name: caption, payload: row })
                                : value,
                        ),
                    ),
            )
        }),
    )
}

export function radial(frame: ChartFrame) {
    if (frame.kind === 'Radar') return radar(frame)
    const view = parts(frame)
    if (!view) return null
    return frame.kind === 'Funnel' ? funnel(frame, view) : pie(frame, view)
}
