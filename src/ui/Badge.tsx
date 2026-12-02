import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

interface BadgeProps {
  tone?: BadgeTone
  /** Leading status dot (status badges); colour is never the only signal. */
  dot?: boolean
  title?: string
  children: ReactNode
}

export default function Badge({ tone = 'neutral', dot = false, title, children }: BadgeProps) {
  return (
    <span className={`ui-badge ui-badge-${tone}`} title={title}>
      {dot && <span className="ui-badge-dot" aria-hidden="true" />}
      {children}
    </span>
  )
}
