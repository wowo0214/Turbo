import {
  Button,
  InputNumber,
  message,
  Space,
  Switch,
  theme,
  Tooltip,
} from 'antd'
import { LineChart } from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components'
import * as echarts from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'
import {
  CopyIcon,
  FileDownIcon,
  Grid2X2Icon,
  ImageDownIcon,
  RotateCcwIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useInterpreterStore } from '@/store/interpreterStore'
import { useSimulationStore } from '@/store/simulationStore'
import type { ScopeResult } from '@/lib/client/simulation'
import type { ButtonProps } from 'antd'

echarts.use([
  LineChart,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  SVGRenderer,
])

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

type ChartToolbar = false | 'scope' | 'signal-analysis'

interface DataZoomRange {
  start?: number
  end?: number
  startValue?: number
  endValue?: number
}

interface DataZoomEvent extends DataZoomRange {
  batch?: DataZoomRange[]
}

function getSeriesColor(index: number) {
  return `hsl(${(index * 137.508) % 360} 68% 48%)`
}

function formatTime(value: number) {
  return String(Number(value.toPrecision(12)))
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
    token: { colorBgElevated, colorBorderSecondary, colorText },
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
    // 自动或变步长模式没有固定数值，使用返回数据中最小的有效时间间隔。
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
  const series = sources.flatMap((source) => {
    const values = getSeries(source.scope)
    return values.map((data, index) => {
      const sampled =
        toolbar !== false && !stepLine
          ? sampleSignal(source.scope.time, data, samplingInterval)
          : { time: source.scope.time, data }
      return {
        key: `${source.key}:${index}`,
        name: source.name
          ? values.length === 1
            ? source.name
            : `${source.name} · 通道 ${index + 1}`
          : `通道 ${index + 1}`,
        ...sampled,
      }
    })
  })
  const chartRef = useRef<HTMLDivElement>(null)
  const chartInstanceRef = useRef<ReturnType<typeof echarts.init> | null>(null)
  const sampleTimeRef = useRef(samplingInterval)
  const timeExtentRef = useRef<{ min: number; max: number } | null>(null)
  const snappingDataZoomRef = useRef(false)
  const [showGrid, setShowGrid] = useState(true)
  const [showLegend, setShowLegend] = useState(true)
  const hasData = series.some(
    (item) => item.time.length > 0 && item.data.length > 0,
  )

  useEffect(() => {
    if (!hasData || !chartRef.current) return

    const chartElement = chartRef.current
    const chart = echarts.init(chartElement, undefined, { renderer: 'svg' })
    chartInstanceRef.current = chart
    const handleDataZoom = (event: unknown) => {
      if (
        toolbar === false ||
        snappingDataZoomRef.current ||
        !timeExtentRef.current
      )
        return

      const zoomEvent = event as DataZoomEvent
      const range = zoomEvent.batch?.[0] ?? zoomEvent
      const { min, max } = timeExtentRef.current
      const extent = max - min
      const startValue =
        range.startValue ??
        (range.start === undefined
          ? undefined
          : min + (extent * range.start) / 100)
      const endValue =
        range.endValue ??
        (range.end === undefined ? undefined : min + (extent * range.end) / 100)
      if (startValue === undefined || endValue === undefined) return

      const step = sampleTimeRef.current
      if (step <= 0) return
      const snap = (value: number) => {
        const snapped = min + Math.round((value - min) / step) * step
        return Math.min(max, Math.max(min, Number(snapped.toFixed(12))))
      }
      let snappedStart = snap(startValue)
      let snappedEnd = snap(endValue)
      if (snappedEnd <= snappedStart) {
        snappedEnd = Math.min(max, Number((snappedStart + step).toFixed(12)))
        if (snappedEnd <= snappedStart) {
          snappedStart = Math.max(min, Number((snappedEnd - step).toFixed(12)))
        }
        if (snappedEnd <= snappedStart) return
      }
      const tolerance = step * 1e-6
      if (
        Math.abs(snappedStart - startValue) <= tolerance &&
        Math.abs(snappedEnd - endValue) <= tolerance
      )
        return

      snappingDataZoomRef.current = true
      chart.dispatchAction({
        type: 'dataZoom',
        batch: [
          {
            dataZoomIndex: 0,
            startValue: snappedStart,
            endValue: snappedEnd,
          },
          {
            dataZoomIndex: 1,
            startValue: snappedStart,
            endValue: snappedEnd,
          },
        ],
      })
      queueMicrotask(() => {
        snappingDataZoomRef.current = false
      })
    }
    chart.on('datazoom', handleDataZoom)
    const resizeObserver = new ResizeObserver(() => chart.resize())
    resizeObserver.observe(chartElement)

    return () => {
      resizeObserver.disconnect()
      chart.off('datazoom', handleDataZoom)
      chartInstanceRef.current = null
      chart.dispose()
    }
  }, [hasData, toolbar])

  useEffect(() => {
    sampleTimeRef.current = samplingInterval
    const chart = chartInstanceRef.current
    if (!chart) return

    const numberFormatter = new Intl.NumberFormat('zh-CN', {
      useGrouping: false,
      minimumFractionDigits: decimalPlaces,
      maximumFractionDigits: decimalPlaces,
    })
    const formatDisplay = (value: number) => numberFormatter.format(value)
    const time = series[0]?.time
    timeExtentRef.current =
      toolbar && time?.length
        ? {
            min: hasTimeRange ? startTime : time[0],
            max: hasTimeRange ? stopTime : time[time.length - 1],
          }
        : null

    chart.setOption(
      {
        animation: false,
        color: series.map((_, index) => getSeriesColor(index)),
        tooltip: {
          trigger: 'axis',
          backgroundColor: colorBgElevated,
          borderColor: colorBorderSecondary,
          textStyle: { color: colorText },
          valueFormatter: (value: unknown) =>
            Array.isArray(value)
              ? value.map((item) => formatDisplay(Number(item))).join(', ')
              : formatDisplay(Number(value)),
        },
        legend: { show: showLegend, top: 8, textStyle: { color: colorText } },
        grid: {
          left: 52,
          right: 42,
          top: showLegend ? 50 : 28,
          bottom: 46,
        },
        xAxis: {
          type: 'value',
          name: 'Time(s)',
          nameLocation: 'end',
          nameGap: 8,
          min: hasTimeRange ? startTime : 'dataMin',
          max: hasTimeRange ? stopTime : 'dataMax',
          axisLabel: { color: colorText, formatter: formatTime },
          axisPointer: {
            label: {
              formatter: ({ value }: { value: number }) => formatTime(value),
            },
          },
          axisLine: { lineStyle: { color: colorText } },
          nameTextStyle: { color: colorText },
          splitLine: {
            show: showGrid,
            lineStyle: { color: 'rgba(128, 128, 128, 0.18)' },
          },
        },
        yAxis: {
          type: 'value',
          name: 'Signal',
          nameLocation: 'end',
          nameGap: 8,
          nameRotate: 0,
          scale: true,
          axisLabel: { color: colorText },
          axisPointer: {
            label: {
              formatter: ({ value }: { value: number }) => String(value),
            },
          },
          axisLine: { show: true, lineStyle: { color: colorText } },
          nameTextStyle: { color: colorText },
          splitLine: {
            show: showGrid,
            lineStyle: { color: 'rgba(128, 128, 128, 0.18)' },
          },
        },
        dataZoom: [
          { type: 'inside' },
          {
            type: 'slider',
            height: 16,
            bottom: 6,
            labelFormatter: formatTime,
            textStyle: { color: colorText },
          },
        ],
        series: series.map((item, index) => {
          const color = getSeriesColor(index)
          return {
            id: item.key,
            name: item.name,
            type: 'line',
            step: stepLine ? 'end' : false,
            smooth: false,
            showSymbol: item.data.length === 1,
            symbolSize: item.data.length === 1 ? 10 : 4,
            connectNulls: true,
            lineStyle: { color, width: 2, opacity: 1 },
            itemStyle: { color },
            emphasis: { lineStyle: { color, width: 3, opacity: 1 } },
            data: item.data.map((value, timeIndex) => [
              item.time[timeIndex],
              value,
            ]),
          }
        }),
      },
      { replaceMerge: ['series'] },
    )
  }, [
    colorBgElevated,
    colorBorderSecondary,
    colorText,
    decimalPlaces,
    hasTimeRange,
    samplingInterval,
    series,
    showGrid,
    showLegend,
    startTime,
    stepLine,
    stopTime,
    toolbar,
  ])

  if (!hasData) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center rounded-lg border border-dashed text-muted-foreground">
        暂无仿真数据，请先运行仿真
      </div>
    )
  }

  async function downloadPng() {
    const chart = chartInstanceRef.current
    const chartElement = chartRef.current
    if (!chart || !chartElement) return
    try {
      const image = await svgToPng(
        chart.renderToSVGString(),
        chart.getWidth(),
        chart.getHeight(),
        getComputedStyle(chartElement).backgroundColor,
      )
      const link = document.createElement('a')
      link.href = image
      link.download = `${fileName}.png`
      link.click()
    } catch {
      void messageApi.error('导出图片失败')
    }
  }

  async function copyData() {
    try {
      await navigator.clipboard.writeText(
        getCsvData(series, toolbar === 'signal-analysis'),
      )
      void messageApi.success('已复制数据')
    } catch {
      void messageApi.warning('无法复制数据，请使用「下载数据 (CSV)」')
    }
  }

  function resetZoom() {
    chartInstanceRef.current?.dispatchAction({
      type: 'dataZoom',
      batch: [
        { dataZoomIndex: 0, start: 0, end: 100 },
        { dataZoomIndex: 1, start: 0, end: 100 },
      ],
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {messageHolder}
      {toolbar !== false && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Tooltip title="离散信号使用阶梯线，在下一个采样时刻更新显示值">
            <div className="flex items-center gap-2 text-sm">
              <span>阶梯线</span>
              <Switch
                size="small"
                checked={stepLine}
                aria-label="阶梯线"
                onChange={setStepLine}
              />
            </div>
          </Tooltip>
          <Tooltip title="显示或隐藏图例">
            <div className="flex items-center gap-2 text-sm">
              <span>图例</span>
              <Switch
                size="small"
                checked={showLegend}
                aria-label="显示或隐藏图例"
                onChange={setShowLegend}
              />
            </div>
          </Tooltip>
          <Tooltip
            title={
              stepLine
                ? '阶梯线保留全部原始点，避免漏掉跳变'
                : '设置折线显示的采样时间间隔'
            }
          >
            <Space.Compact size="small">
              <span className="scope-sample-time-label">采样时间</span>
              <InputNumber<number>
                size="small"
                disabled={stepLine}
                min={0}
                step={0.01}
                changeOnBlur={false}
                value={displayedSampleTime}
                style={{ width: 60 }}
                controls={false}
                aria-label="采样时间"
                onChange={setSampleTimeDraft}
                onBlur={() => {
                  const target = displayedSampleTime
                  if (
                    target === null ||
                    !Number.isFinite(target) ||
                    target <= 0 ||
                    target < simulationStep - simulationStep * 1e-9
                  ) {
                    messageApi.error(
                      simulationStep > 0
                        ? `采样时间不得小于仿真步长：${formatTime(simulationStep)} s`
                        : '采样时间必须大于 0',
                    )
                    setSampleTimeDraft(undefined)
                    setSampleTime(Math.max(sampleTime, simulationStep))
                    return
                  }
                  setSampleTime(target)
                  setSampleTimeDraft(undefined)
                }}
              />
              <span className="scope-sample-time-unit">s</span>
            </Space.Compact>
          </Tooltip>
          <Space.Compact size="small">
            <span className="scope-sample-time-label">小数位数</span>
            <InputNumber<number>
              size="small"
              min={0}
              max={12}
              step={1}
              precision={0}
              value={decimalPlaces}
              style={{ width: 30 }}
              controls={false}
              aria-label="小数位数"
              onChange={(value) => {
                if (value !== null && Number.isFinite(value))
                  setDecimalPlaces(Math.min(12, Math.max(0, Math.round(value))))
              }}
            />
          </Space.Compact>
          <div className="flex items-center gap-1">
            <ChartAction
              label={showGrid ? '隐藏网格' : '显示网格'}
              type={showGrid ? 'primary' : 'default'}
              aria-pressed={showGrid}
              icon={<Grid2X2Icon size={14} />}
              onClick={() => setShowGrid((visible) => !visible)}
            />
            {toolbar === 'scope' && (
              <ChartAction
                label="下载图片 (PNG)"
                icon={<ImageDownIcon size={14} />}
                onClick={downloadPng}
              />
            )}
            <ChartAction
              label="下载数据 (CSV)"
              icon={<FileDownIcon size={14} />}
              onClick={() =>
                downloadFile(
                  getCsvData(series, toolbar === 'signal-analysis'),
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
              label="重置缩放"
              icon={<RotateCcwIcon size={14} />}
              onClick={resetZoom}
            />
          </div>
        </div>
      )}
      <div
        ref={chartRef}
        className="min-h-0 w-full flex-1 bg-background text-foreground"
        role="img"
        aria-label="Scope 仿真折线图"
      />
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
