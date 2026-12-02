import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider, useToast } from '../Toast'

function Trigger({ message, tone }: { message: string; tone?: 'success' | 'error' }) {
  const { notify } = useToast()
  return <button onClick={() => notify(message, { tone })}>Notify</button>
}

describe('Toast', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('announces messages in a polite live region', async () => {
    render(
      <ToastProvider>
        <Trigger message="Saved!" />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Notify' }))
    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent('Saved!')
  })

  it('auto-dismisses after its duration', () => {
    vi.useFakeTimers()
    render(
      <ToastProvider>
        <Trigger message="Bye soon" />
      </ToastProvider>,
    )
    act(() => screen.getByRole('button', { name: 'Notify' }).click())
    expect(screen.getByText('Bye soon')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(3600))
    expect(screen.queryByText('Bye soon')).not.toBeInTheDocument()
  })

  it('can be dismissed manually and styles errors distinctly', async () => {
    render(
      <ToastProvider>
        <Trigger message="Broken" tone="error" />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Notify' }))
    expect(screen.getByText('Broken').closest('.ui-toast')).toHaveClass('ui-toast-error')
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Broken')).not.toBeInTheDocument()
  })

  it('throws when used outside a provider', () => {
    expect(() => render(<Trigger message="x" />)).toThrow(/useToast must be used within a ToastProvider/)
  })
})
