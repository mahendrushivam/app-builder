interface SparklineProps {
  values: number[]
  width?: number
  height?: number
  /** Spoken summary (the line itself is decorative). */
  label: string
}

/** Tiny inline trend line for table rows; no chart library needed. */
export default function Sparkline({ values, width = 80, height = 22, label }: SparklineProps) {
  if (values.length < 2) return null
  const max = Math.max(...values, 1)
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * (width - 2) + 1).toFixed(1)},${(height - 2 - (v / max) * (height - 5)).toFixed(1)}`)
    .join(' ')
  return (
    <svg className="ui-sparkline" width={width} height={height} role="img" aria-label={label}>
      <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  )
}
