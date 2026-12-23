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

import { Rectangle } from './chartParts.ts'
import { geometry, type Geometry } from './chartScale.ts'
type Series = Geometry['plotted'][number]
type Point = NonNullable<Series['points'][number]>
function ticks({
    frame: { data },
    numeric,
    numberCategory,
    numericX,
    valueScale,
    right,
    left,
    horizontal,
    bottom,
    top,
    label,
    center,
}: Geometry) {
    const room = horizontal ? (bottom - top) / 23 : (right - left) / 57
    const interval = Math.max(1, Math.ceil(data.length / Math.max(1, room)))
    const valueTicks = valueScale.ticks.filter((v) => numeric.allowDecimals !== false || Number.isInteger(v))
    const catTicks = numberCategory
        ? numericX.ticks.map((v) => ({ v, at: numericX.at(v) }))
        : data.flatMap((row, i) => (i % interval === 0 ? [{ v: label(row, i), at: center(i) }] : []))

    return { catTicks, valueTicks }
}
type Ticks = ReturnType<typeof ticks>
function gridLines(
    { frame, horizontal, valueScale, top, left, right, bottom }: Geometry,
    { catTicks, valueTicks }: Ticks,
) {
    const grid = frame.nodes.some((node) => chartPart(node) === 'CartesianGrid')
        ? frame.pick('CartesianGrid')
        : undefined
    const gridLine = (x1: number, y1: number, x2: number, y2: number) =>
        h('line', {
            x1,
            y1,
            x2,
            y2,
            stroke: grid?.stroke ?? rule,
            'stroke-opacity': grid?.strokeOpacity,
            'stroke-dasharray': grid?.strokeDasharray,
        })
    return (
        grid &&
        h(
            'g',
            { class: 'recharts-cartesian-grid' },
            grid[horizontal ? 'vertical' : 'horizontal'] !== false &&
                valueTicks.map((v) =>
                    horizontal
                        ? gridLine(valueScale.at(v), top, valueScale.at(v), bottom)
                        : gridLine(left, valueScale.at(v), right, valueScale.at(v)),
                ),
            grid[horizontal ? 'horizontal' : 'vertical'] !== false &&
                catTicks.map(({ at }) =>
                    horizontal ? gridLine(left, at, right, at) : gridLine(at, top, at, bottom),
                ),
        )
    )
}
function chartAxes(
    { category, numeric, rightAxis, secondary, horizontal, valueScale, left, right, bottom }: Geometry,
    { catTicks, valueTicks }: Ticks,
) {
    return [
        !category.hide &&
            category.tick !== false &&
            Object.keys(category).length > 0 &&
            h(
                'g',
                { class: horizontal ? 'recharts-yAxis' : 'recharts-xAxis' },
                catTicks.map(({ v, at }) =>
                    tickText(
                        category,
                        v,
                        horizontal ? left - 5 : at,
                        horizontal ? at + 3 : bottom + 16,
                        horizontal ? 'end' : 'middle',
                    ),
                ),
            ),
        !numeric.hide &&
            numeric.tick !== false &&
            Object.keys(numeric).length > 0 &&
            h(
                'g',
                { class: horizontal ? 'recharts-xAxis' : 'recharts-yAxis' },
                valueTicks.map((v) =>
                    tickText(
                        numeric,
                        v,
                        horizontal ? valueScale.at(v) : left - 5,
                        horizontal ? bottom + 16 : valueScale.at(v) + 3,
                        horizontal ? 'middle' : 'end',
                    ),
                ),
            ),
        rightAxis &&
            !rightAxis.hide &&
            h(
                'g',
                { class: 'recharts-yAxis' },
                secondary.ticks.map((v) => tickText(rightAxis, v, right + 5, secondary.at(v) + 3, 'start')),
            ),
    ]
}

function referencePoints(p: ChartProps, { horizontal, valueScale }: Geometry) {
    const axis = horizontal ? 'x' : 'y'
    const first = number(p[axis] ?? p[axis + '1'])
    const last = number(p[axis + '2']) ?? first
    if (
        first === null ||
        last === null ||
        Math.max(first, last) < valueScale.min ||
        Math.min(first, last) > valueScale.max
    )
        return null
    const a = valueScale.at(Math.max(valueScale.min, Math.min(valueScale.max, first)))
    const b = valueScale.at(Math.max(valueScale.min, Math.min(valueScale.max, last)))
    return { a, b }
}
function referenceCaption(props: ChartProps) {
    return typeof props.label === 'object' ? props.label : null
}
function references(view: Geometry) {
    const { refs, horizontal, left, top, right, bottom } = view
    return refs.map((node) => {
        const p = config(node)

        const points = referencePoints(p, view)
        if (!points) return null
        const { a, b } = points
        const caption = referenceCaption(p)
        return h(
            'g',
            { class: chartPart(node) === 'ReferenceLine' ? 'recharts-reference-line' : 'recharts-reference-area' },
            chartPart(node) === 'ReferenceLine'
                ? h('line', {
                      x1: horizontal ? a : left,
                      x2: horizontal ? a : right,
                      y1: horizontal ? top : a,
                      y2: horizontal ? bottom : a,
                      stroke: p.stroke,
                      'stroke-dasharray': p.strokeDasharray,
                  })
                : h('rect', {
                      x: horizontal ? Math.min(a, b) : left,
                      y: horizontal ? top : Math.min(a, b),
                      width: horizontal ? Math.abs(a - b) : right - left,
                      height: horizontal ? bottom - top : Math.abs(a - b),
                      fill: p.fill,
                      'fill-opacity': p.fillOpacity,
                  }),
            caption &&
                tickText(
                    { tick: caption },
                    caption.value,
                    horizontal ? a + 3 : left + 4,
                    horizontal ? top + 10 : a - 3,
                    'start',
                ),
        )
    })
}

function appearance(
    { center, rightAxis, secondary, valueScale, bars, gap }: Geometry,
    { kind, settings, points, node, band, slot }: Series,
) {
    const y = rightAxis && settings.yAxisId === rightAxis.yAxisId ? secondary : valueScale
    const barSlot = bars.indexOf(band)
    const thickness = Math.min(
        settings.barSize ?? Infinity,
        settings.maxBarSize ?? Infinity,
        (gap * 0.76) / Math.max(1, bars.length),
    )
    const fill = settings.fill ?? settings.stroke ?? color(slot)
    const cells = nested(node).filter((child) => chartPart(child) === 'Cell')
    const labels = nested(node).find((child) => chartPart(child) === 'LabelList')
    const labelProps = config(labels)
    const at = (p: NonNullable<(typeof points)[number]>) => [center(p.i, p.x), y.at(p.end)]
    return { y, barSlot, thickness, fill, cells, labels, labelProps, at }
}
type Appearance = ReturnType<typeof appearance>
function lines({ center }: Geometry, { kind, settings, points }: Series, { at, y }: Appearance) {
    const paths: string[] = []
    let path: string[] = []
    let bases: string[] = []
    function closePath() {
        if (!path.length) return
        paths.push('M' + path.join(' L') + (kind === 'Area' ? ' L' + bases.reverse().join(' L') + ' Z' : ''))
        path = []
        bases = []
    }
    if (kind === 'Line' || kind === 'Area') {
        points.forEach((p) => {
            if (!p) {
                if (!settings.connectNulls) closePath()
                return
            }
            path.push(at(p).join(' '))
            bases.push([center(p.i, p.x), y.at(settings.stackId != null ? p.base : y.baseline)].join(' '))
        })
        closePath()
    }
    return paths
}
function barShape(settings: ChartProps, shape: import('./chartParts.ts').BarShapeProps) {
    if (typeof settings.shape === 'function') return settings.shape(shape)
    return h(settings.shape ?? Rectangle, shape)
}
function drawPoint(view: Geometry, series: Series, visual: Appearance, p: Point) {
    const {
        horizontal,
        bars,
        label,
        frame: { mark, tag },
    } = view
    const { kind, settings } = series
    if (kind === 'Bar' && !p.value) return null
    const { y, at, barSlot, thickness, fill, cells, labels, labelProps } = visual
    const [x, end] = at(p) as [number, number]
    const start = y.at(settings.stackId != null ? p.base : y.baseline)
    const caption = label(p.row, p.i)
    const title = tag(p.row, caption, p.value, settings)
    const handlers = mark(p.row, p.i, caption, p.value, settings)
    const itemColor = config(cells[p.i]).fill ?? fill
    const offset = (barSlot - (bars.length - 1) / 2) * thickness - thickness / 2
    const rect = horizontal
        ? { x: Math.min(start, end), y: x + offset, width: Math.abs(end - start), height: thickness }
        : { x: x + offset, y: Math.min(start, end), width: thickness, height: Math.abs(end - start) }
    const shape = {
        ...rect,
        radius: settings.radius,
        fill: itemColor,
        payload: p.row,
        stroke: settings.stroke,
        strokeWidth: settings.strokeWidth,
        fillOpacity: settings.fillOpacity,
        value: p.value,
        index: p.i,
    }
    const drawable =
        kind === 'Bar'
            ? barShape(settings, shape)
            : h('circle', {
                  cx: x,
                  cy: end,
                  r: kind === 'Scatter' ? 4 : settings.dot === false ? 9 : 3,
                  fill: itemColor,
                  'fill-opacity': settings.dot === false ? 0 : 1,
              })

    return h(
        'g',
        { key: p.i, class: kind === 'Bar' ? 'recharts-bar-rectangle' : undefined, ...handlers },
        drawable,
        title,
        labels && h('g', { class: 'recharts-label-list' }, pointLabel(p, labelProps, horizontal, x, end)),
    )
}
function pointLabel(p: Point, labelProps: ChartProps, horizontal: boolean, x: number, end: number) {
    const rawLabel = read(p.row, labelProps.dataKey) ?? p.value
    const labelX = horizontal ? end + 5 : x
    const labelY = horizontal ? x + 3 : end - 5
    return h(
        'text',
        {
            x: labelX,
            y: labelY,
            'text-anchor': horizontal ? 'start' : 'middle',
            'font-size': labelProps.fontSize ?? 10,
            fill: labelProps.fill ?? ink,
            style: labelProps.style,
        },
        text(labelProps.formatter?.(rawLabel) ?? rawLabel),
    )
}
function plot(view: Geometry, item: Series) {
    const { kind, settings, slot } = item
    const visual = appearance(view, item)
    const { fill } = visual
    const paths = lines(view, item, visual)
    const marks = item.points.map((p) => p && drawPoint(view, item, visual, p))
    return h(
        'g',
        { class: 'recharts-' + kind.toLowerCase(), key: slot },
        paths.map((d) =>
            h('path', {
                d,
                stroke: settings.stroke ?? fill,
                'stroke-width': settings.strokeWidth ?? 2,
                fill: kind === 'Area' ? fill : 'none',
                'fill-opacity': settings.fillOpacity ?? 0.25,
            }),
        ),
        marks,
    )
}
export function cartesian(frame: ChartFrame) {
    const view = geometry(frame)
    const values = ticks(view)
    return [
        gridLines(view, values),
        references(view),
        view.plotted.map((item) => plot(view, item)),
        chartAxes(view, values),
    ]
}
