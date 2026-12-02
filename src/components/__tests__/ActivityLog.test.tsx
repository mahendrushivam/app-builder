import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import ActivityLog from '../ActivityLog'

describe('ActivityLog', () => {
  it('shows an empty message when there is no activity', () => {
    render(<ActivityLog entries={[]} />)
    expect(screen.getByText('No activity yet')).toBeInTheDocument()
  })

  it('renders the merged timeline in the order given (newest first from the API)', () => {
    render(
      <ActivityLog
        entries={[
          { kind: 'event', user: 'bob', action: 'Rotated secret "api_key"', at: '2026-01-03T00:00:00Z', version: null },
          { kind: 'version', user: 'bob', action: 'Updated name', at: '2026-01-02T00:00:00Z', version: 2 },
          {
            kind: 'version',
            user: 'alice',
            action: 'Created connector',
            at: '2026-01-01T00:00:00Z',
            version: 1,
            archived: true,
          },
        ]}
      />,
    )
    const rows = screen.getAllByRole('row').slice(1) // skip header row
    expect(rows[0]).toHaveTextContent('Rotated secret "api_key"')
    expect(within(rows[1]).getByText('v2')).toBeInTheDocument()
    expect(within(rows[2]).getByText('Archived')).toBeInTheDocument()
  })
})
