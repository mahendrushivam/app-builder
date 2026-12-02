import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Table from '../Table'
import type { TableColumn } from '../Table'

interface Row {
  id: string
  name: string
  email: string
}

const columns: TableColumn<Row>[] = [
  { key: 'name', header: 'Name', render: (r) => r.name },
]

const twoColumns: TableColumn<Row>[] = [
  { key: 'name', header: 'Name', render: (r) => r.name },
  { key: 'email', header: 'Email', render: (r) => r.email },
]

describe('Table', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('shows the empty message when there are no rows', () => {
    render(<Table columns={columns} rows={[]} rowKey={(r) => r.id} emptyMessage="Nothing here" />)
    expect(screen.getByText('Nothing here')).toBeInTheDocument()
  })

  it('renders one row per item using the column render function', () => {
    const rows: Row[] = [
      { id: '1', name: 'Alpha', email: 'a@x.com' },
      { id: '2', name: 'Beta', email: 'b@x.com' },
    ]
    render(<Table columns={columns} rows={rows} rowKey={(r) => r.id} />)
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('Beta')).toBeInTheDocument()
  })

  it('calls onRowClick with the clicked row', async () => {
    const onRowClick = vi.fn()
    const rows: Row[] = [{ id: '1', name: 'Alpha', email: 'a@x.com' }]
    render(<Table columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={onRowClick} />)
    await userEvent.click(screen.getByText('Alpha'))
    expect(onRowClick).toHaveBeenCalledWith(rows[0])
  })

  it('does not show a Columns toggle without a storageKey', () => {
    render(<Table columns={twoColumns} rows={[]} rowKey={(r) => r.id} />)
    expect(screen.queryByRole('button', { name: '⚙ Columns' })).not.toBeInTheDocument()
  })

  describe('column customization', () => {
    const rows: Row[] = [{ id: '1', name: 'Alpha', email: 'a@x.com' }]

    it('hides a column when it is unchecked in the Columns menu', async () => {
      render(
        <Table columns={twoColumns} rows={rows} rowKey={(r) => r.id} storageKey="test-table" />,
      )
      expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: '⚙ Columns' }))
      await userEvent.click(screen.getByRole('checkbox', { name: 'Email' }))

      expect(screen.queryByRole('columnheader', { name: 'Email' })).not.toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    })

    it('persists column visibility to localStorage per storageKey', async () => {
      render(
        <Table columns={twoColumns} rows={rows} rowKey={(r) => r.id} storageKey="test-table" />,
      )
      await userEvent.click(screen.getByRole('button', { name: '⚙ Columns' }))
      await userEvent.click(screen.getByRole('checkbox', { name: 'Email' }))

      const stored = JSON.parse(
        localStorage.getItem('app-builder:table-columns:test-table') ?? '[]',
      )
      expect(stored).toEqual(['email'])
    })

    it('restores hidden columns from localStorage on mount', () => {
      localStorage.setItem('app-builder:table-columns:test-table', JSON.stringify(['email']))
      render(
        <Table columns={twoColumns} rows={rows} rowKey={(r) => r.id} storageKey="test-table" />,
      )
      expect(screen.queryByRole('columnheader', { name: 'Email' })).not.toBeInTheDocument()
    })

    it('never hides a column marked toggleable: false', async () => {
      const withAlwaysOn: TableColumn<Row>[] = [
        ...twoColumns,
        { key: 'actions', header: 'Actions', toggleable: false, render: () => null },
      ]
      render(
        <Table columns={withAlwaysOn} rows={rows} rowKey={(r) => r.id} storageKey="test-table" />,
      )
      await userEvent.click(screen.getByRole('button', { name: '⚙ Columns' }))
      expect(screen.queryByRole('checkbox', { name: 'Actions' })).not.toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument()
    })
  })

  it('uses a localized label for the column control', () => {
    render(<Table columns={twoColumns} rows={[]} rowKey={(r) => r.id} storageKey="t-label" columnsLabel="Columnas" />)
    expect(screen.getByRole('button', { name: '⚙ Columnas' })).toBeInTheDocument()
  })

  it('labels each cell with its column header for the stacked mobile layout', () => {
    render(
      <Table columns={twoColumns} rows={[{ id: '1', name: 'Ada', email: 'ada@x.io' }]} rowKey={(r) => r.id} mobileCards />,
    )
    expect(screen.getByRole('table')).toHaveClass('ui-table-mobile-cards')
    expect(screen.getByText('ada@x.io').closest('td')).toHaveAttribute('data-label', 'Email')
  })

  it('makes clickable rows keyboard-reachable and opens them with Enter', async () => {
    const onRowClick = vi.fn()
    render(
      <Table
        columns={columns}
        rows={[{ id: '1', name: 'Ada', email: '' }]}
        rowKey={(r) => r.id}
        onRowClick={onRowClick}
      />,
    )
    const row = screen.getByText('Ada').closest('tr') as HTMLElement
    expect(row).toHaveAttribute('tabindex', '0')
    row.focus()
    await userEvent.keyboard('{Enter}')
    expect(onRowClick).toHaveBeenCalledWith({ id: '1', name: 'Ada', email: '' })
  })
})
