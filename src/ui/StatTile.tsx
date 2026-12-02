import type { ReactNode } from 'react'

interface StatTileProps {
  label: string
  value: ReactNode
  /** Secondary line, e.g. "▲ 18% vs previous 30 days". */
  detail?: ReactNode
  tone?: 'default' | 'up' | 'down'
}

export default function StatTile({ label, value, detail, tone = 'default' }: StatTileProps) {
  return (
    <div className="stat-tile">
      <span className="stat-tile-label">{label}</span>
      <span className="stat-tile-value">{value}</span>
      {detail && <span className={`stat-tile-detail stat-tile-${tone}`}>{detail}</span>}
    </div>
  )
}
