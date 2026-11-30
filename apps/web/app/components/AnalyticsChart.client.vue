<script setup lang="ts">
import { formatMoney } from '@receipt-tracker/contracts'
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
} from 'chart.js'
import ChartDataLabels from 'chartjs-plugin-datalabels'
import { Bar, Pie } from 'vue-chartjs'

ChartJS.register(
  ArcElement,
  BarElement,
  CategoryScale,
  ChartDataLabels,
  Legend,
  LinearScale,
  Tooltip,
)

const props = defineProps<{
  kind: 'bar' | 'pie'
  labels: string[]
  values: number[]
  currency: string
  captions?: string[]
}>()

const colorMode = useColorMode()

const SLICE_COLORS = [
  '#EE693F',
  '#4D85BD',
  '#739F3D',
  '#F5E356',
  '#FA6E59',
  '#F8A055',
  '#556F28',
  '#7A4E8C',
  '#B23A5B',
  '#3FA39B',
  '#C9A66B',
  '#8A5A3B',
]

function cssColor(variable: string, fallback: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${variable})`
  document.body.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color && color !== 'rgba(0, 0, 0, 0)' ? color : fallback
}

const theme = ref({
  text: '#171717',
  muted: '#525252',
  border: 'rgba(0,0,0,0.08)',
  bg: '#ffffff',
  primary: '#16a34a',
})

watch(
  () => colorMode.value,
  async () => {
    await nextTick()
    theme.value = {
      text: cssColor('--ui-text', '#171717'),
      muted: cssColor('--ui-text-muted', '#525252'),
      border: cssColor('--ui-border', 'rgba(0,0,0,0.08)'),
      bg: cssColor('--ui-bg', '#ffffff'),
      primary: cssColor('--ui-primary', '#16a34a'),
    }
  },
  { immediate: true },
)

function percents(values: number[]): number[] {
  const total = values.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return values.map(() => 0)

  const exact = values.map((value) => (value / total) * 100)
  const rounded = exact.map((value) => Math.floor(value))
  let leftover = 100 - rounded.reduce((sum, value) => sum + value, 0)
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction)

  for (const item of order) {
    if (leftover <= 0) break
    rounded[item.index] = (rounded[item.index] ?? 0) + 1
    leftover -= 1
  }

  return rounded
}

function sliceLuminance(hex: string) {
  const n = Number.parseInt(hex.slice(1), 16)
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((value) => {
    const s = value / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const [red = 0, green = 0, blue = 0] = channels
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function sliceInk(hex: string) {
  const L = sliceLuminance(hex)
  const white = 1.05 / (L + 0.05)
  const dark = (L + 0.05) / 0.07
  return white > dark ? '#ffffff' : '#24180F'
}

const chartData = computed(() => {
  const slices = props.values.map((_, index) => SLICE_COLORS[index % SLICE_COLORS.length])

  return {
    labels: props.labels,
    datasets: [
      {
        data: props.values,
        backgroundColor: props.kind === 'pie' ? slices : theme.value.primary,
        borderColor: props.kind === 'pie' ? theme.value.bg : 'transparent',
        borderWidth: props.kind === 'pie' ? 2 : 0,
        borderRadius: props.kind === 'bar' ? 4 : 0,
      },
    ],
  }
})

const options = computed(() => {
  const tick = theme.value.muted
  const textColor = theme.value.text
  const grid = theme.value.border
  const shares = percents(props.values)

  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      datalabels: {
        display: props.kind === 'pie',
        color: (context: { dataIndex: number }) =>
          sliceInk(SLICE_COLORS[context.dataIndex % SLICE_COLORS.length] ?? '#EE693F'),
        textStrokeWidth: 0,
        font: { weight: 600 as const, size: 12 },
        formatter: (_value: number, context: { dataIndex: number }) => {
          const share = shares[context.dataIndex] ?? 0
          return share === 0 ? '' : `${share}%`
        },
      },
      legend: {
        display: props.kind === 'pie',
        position: 'bottom' as const,
        labels: {
          color: textColor,
          boxWidth: 12,
          padding: 12,
          generateLabels: (chart: {
            data: { labels?: unknown[]; datasets: { data: unknown[]; backgroundColor?: unknown }[] }
          }) => {
            const dataset = chart.data.datasets[0]
            const colors = dataset?.backgroundColor
            const labels = chart.data.labels ?? []
            return labels.map((name, index) => ({
              text: `${String(name)} ${shares[index] ?? 0}%`,
              fillStyle: Array.isArray(colors)
                ? String(colors[index])
                : String(colors ?? '#EE693F'),
              fontColor: textColor,
              strokeStyle: 'transparent',
              lineWidth: 0,
              hidden: false,
              index,
              datasetIndex: 0,
            }))
          },
        },
      },
      tooltip: {
        callbacks: {
          title: (items: { dataIndex: number; label: string }[]) => {
            const index = items[0]?.dataIndex ?? 0
            return props.captions?.[index] ?? items[0]?.label ?? ''
          },
          label: (item: { raw: unknown; dataIndex: number }) => {
            const money = formatMoney(Number(item.raw), props.currency)
            if (props.kind !== 'pie') return ` ${money}`
            return ` ${shares[item.dataIndex] ?? 0}% · ${money}`
          },
        },
      },
    },
    scales:
      props.kind === 'pie'
        ? undefined
        : {
            x: {
              ticks: { color: tick, maxRotation: 0, autoSkip: true },
              grid: { display: false },
            },
            y: {
              beginAtZero: true,
              ticks: {
                color: tick,
                maxTicksLimit: 5,
                callback: (value: string | number) => formatMoney(Number(value), props.currency),
              },
              grid: { color: grid },
            },
          },
  }
})
</script>

<template>
  <div class="relative" :class="kind === 'pie' ? 'mx-auto h-80 max-w-md' : 'h-56'">
    <Bar v-if="kind === 'bar'" :key="theme.text" :data="chartData" :options="options" />
    <Pie v-else :key="theme.text" :data="chartData" :options="options" />
  </div>
</template>
