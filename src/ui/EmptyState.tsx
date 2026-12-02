import type { ReactNode } from 'react'

interface EmptyStateProps {
  title: string
  description?: string
  actions?: ReactNode
}

export default function EmptyState({ title, description, actions }: EmptyStateProps) {
  return (
    <div className="ui-empty">
      <svg className="ui-empty-art" width="120" height="90" viewBox="0 0 120 90" fill="none" aria-hidden="true">
        <rect x="10" y="18" width="64" height="46" rx="8" stroke="var(--border-strong)" strokeWidth="2" />
        <rect x="46" y="30" width="64" height="46" rx="8" fill="var(--panel)" stroke="var(--accent)" strokeWidth="2" />
        <path d="M62 48h32M62 58h20" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
        <circle cx="24" cy="30" r="3" fill="var(--border-strong)" />
        <circle cx="34" cy="30" r="3" fill="var(--border-strong)" />
      </svg>
      <h2 className="ui-empty-title">{title}</h2>
      {description && <p className="ui-empty-description">{description}</p>}
      {actions && <div className="ui-empty-actions">{actions}</div>}
    </div>
  )
}
