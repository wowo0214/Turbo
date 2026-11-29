import { defineChart, lineY } from '@tanstack/charts'
import { crosshair } from '@tanstack/charts/crosshair'
import { Chart } from '@tanstack/charts/react'
import { scaleLinear } from '@tanstack/charts/scales/linear'
import { tooltip } from '@tanstack/charts/tooltip'
import { portal } from '@tanstack/charts/tooltip/portal'
import {
  Button,
  InputNumber,
  message,
  Space,
  Switch,
  theme,
  Tooltip,
} from 'antd'
import {
  CopyIcon,
  FileDownIcon,
  Grid2X2Icon,
  ImageDownIcon,
  RotateCcwIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSimulationStore } from '@/store/simulationStore'
import type { ScopeResult } from '@/lib/client/simulation'
import type { ChartCurve } from '@tanstack/charts'
import type { ButtonProps } from 'antd'

const SERIES_PALETTE = [
  '#2563eb',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
] as const

const stepAfterCurve: ChartCurve = {
  line: (points) => {
    if (!points.length) return ''
    const parts = [`M${points[0][0]},${points[0][1]}`]
    for (let index = 1; index < points.length; index += 1) {
      parts.push(`H${points[index][0]}V${points[index][1]}`)
    }
    return parts.join('')
  },
  area: (top, bottom) => {
    if (!top.length) return ''
    const parts = [`M${top[0][0]},${top[0][1]}`]
    for (let index = 1; index < top.length; index += 1) {
      parts.push(`H${top[index][0]}V${top[index][1]}`)
    }
    for (let index = bottom.length - 1; index >= 0; index -= 1) {
      if (index === bottom.length - 1) {
        parts.push(`L${bottom[index][0]},${bottom[index][1]}`)
      } else {
        parts.push(`H${bottom[index][0]}V${bottom[index][1]}`)
      }
    }
    return `${parts.join('')}Z`
  },
}

function getSeries(scope: ScopeResult): number[][] {
  if (!scope.data.length) return []
  if (Array.isArray(scope.data[0])) {
    const rows = scope.data as number[][]
    const count = rows.reduce((max, row) => Math.max(max, row.length), 0)
    return Array.from({ length: count }, (_, index) =>
      rows.map((row) => Number(row[index] ?? 0)),
    )
  }

  const flat = scope.data as number[]
  const count = Math.max(1, (scope.width ?? 1) * (scope.height ?? 1))
  return Array.from({ length: count }, (_, index) =>
    scope.time.map((_, timeIndex) =>
      Number(flat[timeIndex * count + index] ?? 0),
    ),
  )
}

interface ScopeChartSource {
  key: string
  name?: string
  scope: ScopeResult
}

interface ChartPointDatum {
  time: number
  value: number
  series: string
}

type ChartToolbar = false | 'scope' | 'signal-analysis'

function getSeriesColor(index: number) {
  return (
    SERIES_PALETTE[index] ??
    `hsl(${Math.round((index * 137.508) % 360)} 70% 48%)`
  )
}

function formatTime(value: number) {
  return String(Number(value.toPrecision(12)))
}

function getStepDecimals(step: number) {
  if (!Number.isFinite(step) || step <= 0) return 2
  const text = Number(step.toPrecision(12)).toString()
  if (text.includes('e-')) {
    const [mantissa, exp] = text.split('e-')
    const frac = mantissa.split('.')[1]?.length ?? 0
    return Math.min(4, frac + Number(exp))
  }
  const dotIndex = text.indexOf('.')
  return dotIndex >= 0 ? Math.min(4, text.length - dotIndex - 1) : 0
}

function snapTimeToStep(value: number, min: number, max: number, step: number) {
  const bounded = Math.min(max, Math.max(min, value))
  if (step <= 0) return Number(bounded.toPrecision(12))
  const snapped = min + Math.round((bounded - min) / step) * step
  return Math.min(max, Math.max(min, Number(snapped.toPrecision(12))))
}

function escapeCsvCell(value: string | number) {
  const text = String(value)
  return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function hasSharedTimeAxis(
  series: readonly { time: number[]; data: number[] }[],
) {
  const baseTime = series[0]?.time ?? []
  return series.every(
    ({ time }) =>
      time.length === baseTime.length &&
      time.every((value, index) => value === baseTime[index]),
  )
}

function getCsvData(
  series: readonly { name?: string; time: number[]; data: number[] }[],
  useSeriesNames = false,
) {
  const columns = useSeriesNames
    ? series.map((item, index) => item.name?.trim() || `Signal ${index + 1}`)
    : series.length <= 1
      ? ['Signal']
      : series.map((_, index) => `Signal ${index + 1}`)
  const header = ['Time', ...columns].map(escapeCsvCell).join(',')

  if (hasSharedTimeAxis(series)) {
    const time = series[0]?.time ?? []
    const rowCount = Math.min(
      time.length,
      ...series.map(({ data }) => data.length),
    )
    return [
      header,
      ...Array.from({ length: rowCount }, (_, index) =>
        [time[index], ...series.map(({ data }) => data[index] ?? '')].join(','),
      ),
    ].join('\r\n')
  }

  const allTimes = Array.from(new Set(series.flatMap(({ time }) => time))).sort(
    (a, b) => a - b,
  )
  const valuesByTime = series.map(({ time, data }) => {
    const count = Math.min(time.length, data.length)
    const map = new Map<number, number>()
    for (let index = 0; index < count; index += 1) {
      map.set(time[index], data[index])
    }
    return map
  })

  return [
    header,
    ...allTimes.map((time) =>
      [time, ...valuesByTime.map((map) => map.get(time) ?? '')].join(','),
    ),
  ].join('\r\n')
}

function sampleSignal(time: number[], signal: number[], step: number) {
  const count = Math.min(time.length, signal.length)
  if (count <= 1) {
    return { time: time.slice(0, count), data: signal.slice(0, count) }
  }

  const indices = [0]
  let lastTime = time[0]
  for (let index = 1; index < count - 1; index += 1) {
    if (time[index] - lastTime < step - step * 1e-9) continue
    indices.push(index)
    lastTime = time[index]
  }
  indices.push(count - 1)

  return {
    time: indices.map((index) => time[index]),
    data: indices.map((index) => signal[index]),
  }
}

function downloadFile(data: BlobPart, type: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}

async function svgToPng(
  svg: string,
  width: number,
  height: number,
  backgroundColor: string,
) {
  const url = URL.createObjectURL(
    new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
  )
  const image = new Image()
  try {
    image.src = url
    await image.decode()
  } finally {
    URL.revokeObjectURL(url)
  }

  const pixelRatio = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * pixelRatio
  canvas.height = height * pixelRatio
  const context = canvas.getContext('2d')
  if (!context) throw new Error('PNG canvas context is required')
  context.scale(pixelRatio, pixelRatio)
  context.fillStyle = backgroundColor
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  return canvas.toDataURL('image/png')
}

function ChartAction({ label, ...props }: ButtonProps & { label: string }) {
  return (
    <Tooltip title={label}>
      <Button size="small" aria-label={label} {...props} />
    </Tooltip>
  )
}

function ScopeCharts({
  sources,
  toolbar = false,
  fileName = 'scope',
}: {
  sources: ScopeChartSource[]
  toolbar?: ChartToolbar
  fileName?: string
}) {
  const {
    token: { colorBgElevated, colorText },
  } = theme.useToken()
  const simulationConfig = useSimulationStore((state) => state.config)
  const interpreterConfig = useInterpreterStore((state) => state.config)
  const config = simulationConfig ?? interpreterConfig
  const fixedStep = Number(config.SimFixedStep)
  let simulationStep = fixedStep
  if (
    config.Step !== 'FixedStep' ||
    !Number.isFinite(fixedStep) ||
    fixedStep <= 0
  ) {
    let minimum = Infinity
    for (const { scope } of sources) {
      for (let index = 1; index < scope.time.length; index += 1) {
        const delta = scope.time[index] - scope.time[index - 1]
        if (delta > 0 && delta < minimum) minimum = delta
      }
    }
    simulationStep = Number.isFinite(minimum)
      ? Number(minimum.toPrecision(12))
      : 0
  }

  const [sampleTime, setSampleTime] = useState(0.01)
  const [sampleTimeDraft, setSampleTimeDraft] = useState<number | null>()
  const [decimalPlaces, setDecimalPlaces] = useState(2)
  const [messageApi, messageHolder] = message.useMessage()
  const startTime = Number(config.StartTime)
  const stopTime = Number(config.StopTime)
  const hasTimeRange =
    Number.isFinite(startTime) &&
    Number.isFinite(stopTime) &&
    stopTime > startTime
  const samplingInterval = Math.max(sampleTime, simulationStep)
  const displayedSampleTime =
    sampleTimeDraft === undefined ? samplingInterval : sampleTimeDraft
  const [stepLine, setStepLine] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [showLegend, setShowLegend] = useState(true)
  const [hiddenKeys, setHiddenKeys] = useState<string[]>([])
  const [zoomWindow, setZoomWindow] = useState<[number, number] | null>(null)
  const [chartHeight, setChartHeight] = useState(320)
  const chartContainerRef = useRef<HTMLDivElement>(null)

  const series = useMemo(
    () =>
      sources.flatMap((source, sourceIndex) => {
        const values = getSeries(source.scope)
        return values.map((data, index) => {
          const sampled =
            toolbar !== false && !stepLine
              ? sampleSignal(source.scope.time, data, samplingInterval)
              : { time: source.scope.time, data }
          return {
            key: `${source.key}:${index}`,
            colorIndex: sourceIndex === 0 ? index : sourceIndex * 3 + index,
            name: source.name
              ? values.length === 1
                ? source.name
                : `${source.name} · 通道 ${index + 1}`
              : `通道 ${index + 1}`,
            ...sampled,
          }
        })
      }),
    [samplingInterval, sources, stepLine, toolbar],
  )

  const seriesWithColors = useMemo(
    () =>
      series.map((item, index) => ({
        ...item,
        color: getSeriesColor(index),
      })),
    [series],
  )

  const hasData = seriesWithColors.some(
    (item) => item.time.length > 0 && item.data.length > 0,
  )

  const [fullMinX, fullMaxX] = useMemo(() => {
    if (hasTimeRange) return [startTime, stopTime] as const
    let minVal = Infinity
    let maxVal = -Infinity
    for (const item of seriesWithColors) {
      if (!item.time.length) continue
      if (item.time[0] < minVal) minVal = item.time[0]
      if (item.time[item.time.length - 1] > maxVal) {
        maxVal = item.time[item.time.length - 1]
      }
    }
    if (
      !Number.isFinite(minVal) ||
      !Number.isFinite(maxVal) ||
      maxVal <= minVal
    ) {
      return [0, 1] as const
    }
    return [minVal, maxVal] as const
  }, [hasTimeRange, seriesWithColors, startTime, stopTime])

  const activeRange: [number, number] = useMemo(() => {
    if (!zoomWindow) return [fullMinX, fullMaxX]
    const start = Math.max(fullMinX, Math.min(fullMaxX, zoomWindow[0]))
    const end = Math.max(fullMinX, Math.min(fullMaxX, zoomWindow[1]))
    return end > start ? [start, end] : [fullMinX, fullMaxX]
  }, [fullMaxX, fullMinX, zoomWindow])

  const isZoomed = useMemo(() => {
    const span = fullMaxX - fullMinX
    if (zoomWindow === null || span <= 0) return false
    return (
      Math.abs(activeRange[0] - fullMinX) > span * 1e-6 ||
      Math.abs(activeRange[1] - fullMaxX) > span * 1e-6
    )
  }, [activeRange, fullMaxX, fullMinX, zoomWindow])

  const activeRangeRef = useRef(activeRange)
  useEffect(() => {
    activeRangeRef.current = activeRange
  }, [activeRange])

  useEffect(() => {
    const element = chartContainerRef.current
    if (!element || !hasData) return

    const updateHeight = () => {
      const nextHeight = Math.floor(element.getBoundingClientRect().height)
      if (nextHeight > 0) {
        setChartHeight(nextHeight)
      }
    }

    updateHeight()
    const observer = new ResizeObserver(updateHeight)
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasData])

  useEffect(() => {
    const element = chartContainerRef.current
    if (!element || !hasData || toolbar === false || fullMaxX <= fullMinX) {
      return
    }

    const snap = (value: number) =>
      snapTimeToStep(value, fullMinX, fullMaxX, samplingInterval)

    const handleWheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()

      const [curStart, curEnd] = activeRangeRef.current
      const curSpan = curEnd - curStart
      const fullSpan = fullMaxX - fullMinX
      if (curSpan <= 0 || fullSpan <= 0) return

      const factor = event.deltaY > 0 ? 1.25 : 0.8
      const minSpan = Math.min(
        fullSpan,
        Math.max(
          samplingInterval > 0 ? samplingInterval * 2 : fullSpan / 100,
          fullSpan / 200,
        ),
      )
      const targetSpan = Math.min(fullSpan, Math.max(minSpan, curSpan * factor))
      const rect = element.getBoundingClientRect()
      const ratio =
        rect.width > 0
          ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
          : 0.5
      const anchor = curStart + curSpan * ratio

      let nextStart = snap(anchor - targetSpan * ratio)
      let nextEnd = snap(nextStart + targetSpan)
      if (nextEnd >= fullMaxX) {
        nextEnd = fullMaxX
        nextStart = snap(Math.max(fullMinX, nextEnd - targetSpan))
      }
      if (nextStart <= fullMinX) {
        nextStart = fullMinX
        nextEnd = snap(Math.min(fullMaxX, nextStart + targetSpan))
      }
      if (nextEnd <= nextStart && samplingInterval > 0) {
        nextEnd = snap(Math.min(fullMaxX, nextStart + samplingInterval))
        if (nextEnd <= nextStart) {
          nextStart = snap(Math.max(fullMinX, nextEnd - samplingInterval))
        }
      }
      if (nextEnd <= nextStart) return

      const eps = fullSpan * 1e-6
      setZoomWindow(
        nextStart <= fullMinX + eps && nextEnd >= fullMaxX - eps
          ? null
          : [nextStart, nextEnd],
      )
    }

    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [fullMaxX, fullMinX, hasData, samplingInterval, toolbar])

  const visibleSeries = useMemo(
    () => seriesWithColors.filter((item) => !hiddenKeys.includes(item.key)),
    [hiddenKeys, seriesWithColors],
  )

  const numberFormatter = useMemo(
    () =>
      new Intl.NumberFormat('zh-CN', {
        useGrouping: false,
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      }),
    [decimalPlaces],
  )

  const chartDefinition = useMemo(() => {
    const activeSeries = visibleSeries.length ? visibleSeries : seriesWithColors
    const rows: ChartPointDatum[] = []
    for (const item of activeSeries) {
      const count = Math.min(item.time.length, item.data.length)
      for (let index = 0; index < count; index += 1) {
        const time = item.time[index]
        const prevTime = index > 0 ? item.time[index - 1] : time
        const nextTime = index + 1 < count ? item.time[index + 1] : time
        if (nextTime < activeRange[0] || prevTime > activeRange[1]) {
          continue
        }
        rows.push({
          time,
          value: item.data[index],
          series: item.name,
        })
      }
    }

    const gridStyle = showGrid
      ? {
          stroke: '#cbd5e1',
          strokeOpacity: 0.85,
          strokeWidth: 1,
          strokeDasharray: '3 3',
        }
      : false

    return defineChart({
      data: rows,
      marks: [
        lineY(rows, {
          x: 'time',
          y: 'value',
          color: 'series',
          strokeWidth: 2,
          lineCap: 'round',
          lineJoin: 'round',
          curve: stepLine ? stepAfterCurve : undefined,
        }),
        crosshair<number, number>({
          x: {
            stroke: '#64748b',
            strokeOpacity: 0.7,
            strokeWidth: 1,
            strokeDasharray: '4 3',
            label: {
              format: (value) => `${formatTime(Number(value))}s`,
              fontSize: 11,
              fontWeight: 500,
            },
          },
          y: false,
          marker: { radius: 4, strokeWidth: 2 },
        }),
      ],
      scales: {
        x: {
          scale: () => scaleLinear().domain(activeRange),
          nice: false,
          grid: gridStyle,
          axis: {
            label: 'Time (s)',
            ticks: { format: formatTime },
          },
        },
        y: {
          scale: scaleLinear,
          nice: true,
          grid: gridStyle,
          axis: {
            label: 'Signal',
            ticks: {
              format: (value) => numberFormatter.format(Number(value)),
            },
          },
        },
      },
      color: {
        domain: activeSeries.map((item) => item.name),
        range: activeSeries.map((item) => item.color),
      },
      clip: true,
      focus: 'group-x',
      maxFocusDistance: Number.POSITIVE_INFINITY,
      motion: false,
      theme: {
        foreground: colorText,
        muted: colorText,
        grid: '#cbd5e1',
        background: 'transparent',
        palette: activeSeries.map((item) => item.color),
      },
      tooltip: {
        use: tooltip,
        portal,
        motion: false,
        anchor: 'group-center',
        placement: ['right', 'left', 'top', 'bottom'],
        offset: 12,
        sort: 'color-domain',
        content: (points, ctx) => ({
          title: `t = ${formatTime(Number(points[0]?.xValue ?? 0))} s`,
          rows: points.map((point) => ({
            label: point.groupLabel || String(point.group ?? ''),
            value: numberFormatter.format(Number(point.yValue ?? 0)),
            color: point.color,
            active: point === ctx.primaryPoint,
          })),
        }),
      },
    })
  }, [
    activeRange,
    colorText,
    numberFormatter,
    seriesWithColors,
    showGrid,
    stepLine,
    visibleSeries,
  ])

  if (!hasData) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center rounded-lg border border-dashed text-muted-foreground">
        暂无仿真数据，请先运行仿真
      </div>
    )
  }

  function handleChartPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (
      toolbar === false ||
      !isZoomed ||
      event.button !== 0 ||
      (event.target as HTMLElement).closest('button')
    ) {
      return
    }
    const element = chartContainerRef.current
    if (!element) return
    event.preventDefault()

    const startClientX = event.clientX
    const [initialStart, initialEnd] = activeRange
    const span = initialEnd - initialStart
    const width = Math.max(1, element.getBoundingClientRect().width)

    const snap = (value: number) =>
      snapTimeToStep(value, fullMinX, fullMaxX, samplingInterval)

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const deltaTime = -((moveEvent.clientX - startClientX) / width) * span
      let nextStart = snap(initialStart + deltaTime)
      let nextEnd = snap(nextStart + span)
      if (nextEnd > fullMaxX) {
        nextEnd = fullMaxX
        nextStart = snap(Math.max(fullMinX, nextEnd - span))
      }
      if (nextStart < fullMinX) {
        nextStart = fullMinX
        nextEnd = snap(Math.min(fullMaxX, nextStart + span))
      }
      if (nextEnd > nextStart) {
        setZoomWindow([nextStart, nextEnd])
      }
    }

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerUp)
  }

  async function downloadPng() {
    const svgElement = chartContainerRef.current?.querySelector('svg')
    if (!svgElement) return
    try {
      const rect = svgElement.getBoundingClientRect()
      const width = Math.max(1, Math.round(rect.width))
      const height = Math.max(1, Math.round(rect.height))
      const serialized = new XMLSerializer().serializeToString(svgElement)
      const image = await svgToPng(serialized, width, height, colorBgElevated)
      const link = document.createElement('a')
      link.href = image
      link.download = `${fileName}.png`
      link.click()
    } catch (error) {
      console.error('导出 Scope PNG 失败', error)
      void messageApi.error('导出 PNG 失败')
    }
  }

  async function copyData() {
    try {
      await navigator.clipboard.writeText(
        getCsvData(seriesWithColors, toolbar === 'signal-analysis'),
      )
      void messageApi.success('数据已复制')
    } catch (error) {
      console.error('复制 Scope 数据失败', error)
      void messageApi.error('复制数据失败')
    }
  }

  function resetZoom() {
    setZoomWindow(null)
  }

  function toggleSeries(key: string) {
    setHiddenKeys((prev) =>
      prev.includes(key)
        ? prev.filter((item) => item !== key)
        : prev.length + 1 >= seriesWithColors.length
          ? prev
          : [...prev, key],
    )
  }

  const zoomTimeDecimals = getStepDecimals(samplingInterval)
  const zoomTimeMinWidth =
    Math.max(
      fullMinX.toFixed(zoomTimeDecimals).length,
      fullMaxX.toFixed(zoomTimeDecimals).length,
    ) + 1

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      {messageHolder}
      {toolbar !== false && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 text-xs text-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 select-none">
              <span>阶梯线</span>
              <Switch size="small" checked={stepLine} onChange={setStepLine} />
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 select-none">
              <span>图例</span>
              <Switch
                size="small"
                checked={showLegend}
                onChange={setShowLegend}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Tooltip title="设置折线显示的采样时间间隔">
                <Space.Compact size="small">
                  <Space.Addon>采样时间</Space.Addon>
                  <InputNumber
                    size="small"
                    min={simulationStep || 0.0001}
                    step={0.01}
                    precision={4}
                    value={displayedSampleTime}
                    disabled={stepLine}
                    className="w-20"
                    aria-label="采样时间"
                    onChange={(value) => {
                      setSampleTimeDraft(value)
                      if (value === null || value <= 0) return
                      setSampleTime(Math.max(value, simulationStep))
                    }}
                    onBlur={() => setSampleTimeDraft(undefined)}
                  />
                  <Space.Addon>s</Space.Addon>
                </Space.Compact>
              </Tooltip>
              <Tooltip title="设置显示数据的小数位数">
                <Space.Compact size="small">
                  <Space.Addon>小数位数</Space.Addon>
                  <InputNumber
                    size="small"
                    min={0}
                    max={6}
                    step={1}
                    precision={0}
                    value={decimalPlaces}
                    className="w-12"
                    aria-label="小数位数"
                    onChange={(value) => {
                      if (value !== null) setDecimalPlaces(value)
                    }}
                  />
                </Space.Compact>
              </Tooltip>
            </div>
            <span className="hidden h-4 w-px bg-border/80 sm:inline-block" />
            <div className="flex items-center gap-1">
              <ChartAction
                label="网格线"
                type={showGrid ? 'primary' : 'default'}
                icon={<Grid2X2Icon size={14} />}
                onClick={() => setShowGrid((visible) => !visible)}
              />
              <ChartAction
                label="保存图片"
                icon={<ImageDownIcon size={14} />}
                onClick={downloadPng}
              />
              <ChartAction
                label="导出 CSV"
                icon={<FileDownIcon size={14} />}
                onClick={() =>
                  downloadFile(
                    getCsvData(seriesWithColors, toolbar === 'signal-analysis'),
                    'text/csv;charset=utf-8',
                    `${fileName}.csv`,
                  )
                }
              />
              <ChartAction
                label="复制数据"
                icon={<CopyIcon size={14} />}
                onClick={copyData}
              />
              <ChartAction
                label="重置缩放（滚轮缩放 · 拖拽平移 · 双击重置）"
                icon={<RotateCcwIcon size={14} />}
                disabled={!isZoomed}
                onClick={resetZoom}
              />
            </div>
          </div>
        </div>
      )}

      {showLegend && (
        <div className="flex flex-wrap items-center gap-3 px-1">
          {seriesWithColors.map((item) => {
            const hidden = hiddenKeys.includes(item.key)
            return (
              <button
                key={item.key}
                type="button"
                title={hidden ? '点击显示通道' : '点击隐藏通道'}
                onClick={() => toggleSeries(item.key)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 text-xs transition hover:bg-muted/60 ${
                  hidden
                    ? 'text-muted-foreground opacity-40 line-through'
                    : 'text-foreground'
                }`}
              >
                <span
                  className="inline-block h-[2.5px] w-3.5 shrink-0 rounded-full"
                  style={{ backgroundColor: item.color }}
                />
                <span>{item.name}</span>
              </button>
            )
          })}
        </div>
      )}

      <div
        ref={chartContainerRef}
        onPointerDown={handleChartPointerDown}
        onDoubleClick={() => {
          if (isZoomed) resetZoom()
        }}
        className={`relative min-h-0 w-full flex-1 overflow-hidden bg-background text-foreground select-none [&_svg]:select-none ${
          isZoomed ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        {toolbar !== false && isZoomed && (
          <div className="pointer-events-auto absolute top-2 right-3 z-10 inline-flex items-center gap-2.5 rounded-lg border border-border bg-background/95 px-3 py-1 text-xs text-foreground shadow-sm backdrop-blur-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                Start
              </span>
              <span
                className="inline-block text-right font-mono font-semibold tabular-nums"
                style={{ minWidth: `${zoomTimeMinWidth}ch` }}
              >
                {activeRange[0].toFixed(zoomTimeDecimals)}s
              </span>
            </span>
            <span className="h-3.5 w-px bg-border" />
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-rose-500" />
              <span className="font-medium text-rose-700 dark:text-rose-400">
                End
              </span>
              <span
                className="inline-block text-right font-mono font-semibold tabular-nums"
                style={{ minWidth: `${zoomTimeMinWidth}ch` }}
              >
                {activeRange[1].toFixed(zoomTimeDecimals)}s
              </span>
            </span>
            <span className="h-3.5 w-px bg-border" />
            <button
              type="button"
              onClick={resetZoom}
              title="双击图表也可重置缩放"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-medium text-foreground transition hover:bg-muted"
            >
              <RotateCcwIcon size={12} />
              <span>重置</span>
            </button>
          </div>
        )}
        <Chart
          definition={chartDefinition}
          height={chartHeight}
          ariaLabel="Scope 仿真折线图"
          className="h-full w-full"
        />
      </div>
    </div>
  )
}

function ScopeChart({ scope }: { scope: ScopeResult }) {
  const sources = [{ key: scope.uuid ?? scope.path ?? 'scope', scope }]
  return (
    <ScopeCharts
      sources={sources}
      toolbar="scope"
      fileName={scope.name?.trim() || 'scope'}
    />
  )
}

function ScopeComparisonChart({
  scopes,
}: {
  scopes: { key: string; name: string; scope: ScopeResult }[]
}) {
  return (
    <ScopeCharts
      sources={scopes}
      toolbar="signal-analysis"
      fileName="signal-analysis"
    />
  )
}

export { ScopeChart, ScopeComparisonChart }
