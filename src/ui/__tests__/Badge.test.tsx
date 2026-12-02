import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import Badge from '../Badge'

describe('Badge', () => {
  it('renders its children', () => {
    render(<Badge>secret</Badge>)
    expect(screen.getByText('secret')).toBeInTheDocument()
  })

  it('defaults to the neutral tone', () => {
    render(<Badge>secret</Badge>)
    expect(screen.getByText('secret')).toHaveClass('ui-badge-neutral')
  })

  it('applies the requested tone', () => {
    render(<Badge tone="success">ok</Badge>)
    expect(screen.getByText('ok')).toHaveClass('ui-badge-success')
  })

  it('renders a decorative status dot when asked', () => {
    const { container } = render(<Badge tone="warning" dot>Draft</Badge>)
    expect(container.querySelector('.ui-badge-dot')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('Draft')).toHaveClass('ui-badge-warning')
  })
})
