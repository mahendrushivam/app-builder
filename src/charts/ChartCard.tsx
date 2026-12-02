import type { ReactNode } from 'react'

interface ChartCardProps {
  title: string
  description?: string
  children: ReactNode
}

export default function ChartCard({ title, description, children }: ChartCardProps) {
  return (
    <section className="chart-card">
      <header className="chart-card-header">
        <h3>{title}</h3>
        {description && <p className="muted">{description}</p>}
      </header>
      <div className="chart-card-body">{children}</div>
    </section>
  )
}
