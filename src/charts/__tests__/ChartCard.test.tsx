import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import ChartCard from '../ChartCard'

describe('ChartCard', () => {
  it('renders the title and children', () => {
    render(
      <ChartCard title="Apps by Type">
        <div>chart body</div>
      </ChartCard>,
    )
    expect(screen.getByText('Apps by Type')).toBeInTheDocument()
    expect(screen.getByText('chart body')).toBeInTheDocument()
  })

  it('renders an optional description', () => {
    render(<ChartCard title="Title" description="Bar chart" children={<div />} />)
    expect(screen.getByText('Bar chart')).toBeInTheDocument()
  })

  it('omits the description when none is given', () => {
    render(<ChartCard title="Title" children={<div />} />)
    expect(screen.queryByText('Bar chart')).not.toBeInTheDocument()
  })
})
