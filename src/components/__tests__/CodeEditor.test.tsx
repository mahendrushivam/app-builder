import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import CodeEditor from '../CodeEditor'

function viewOf(container: HTMLElement): EditorView {
  const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
  if (!view) throw new Error('no CodeMirror view')
  return view
}

describe('CodeEditor (real CodeMirror 6)', () => {
  it('renders the document with an accessible, described editing area', () => {
    render(
      <>
        <CodeEditor value={'print("hi")\n'} language="python" onChange={vi.fn()} ariaLabel="Code of fetch.py" describedBy="help" />
        <p id="help">Tab indents.</p>
      </>,
    )
    const content = screen.getByRole('textbox', { name: 'Code of fetch.py' })
    expect(content).toHaveAttribute('aria-describedby', 'help')
    expect(content).toHaveTextContent('print("hi")')
  })

  it('reports edits through onChange', () => {
    const onChange = vi.fn()
    const { container } = render(<CodeEditor value="a" language="javascript" onChange={onChange} ariaLabel="code" />)
    const view = viewOf(container)
    act(() => view.dispatch({ changes: { from: 1, insert: 'bc' } }))
    expect(onChange).toHaveBeenLastCalledWith('abc')
  })

  it('replaces the document when the value changes from outside (discard / reload)', () => {
    function Harness() {
      const [value, setValue] = useState('original')
      return (
        <>
          <button onClick={() => setValue('restored')}>restore</button>
          <CodeEditor value={value} language="python" onChange={setValue} ariaLabel="code" />
        </>
      )
    }
    const { container } = render(<Harness />)
    act(() => screen.getByRole('button', { name: 'restore' }).click())
    expect(viewOf(container).state.doc.toString()).toBe('restored')
  })

  it('switches language when the file type changes', () => {
    const { container, rerender } = render(<CodeEditor value="x" language="python" onChange={vi.fn()} ariaLabel="code" />)
    expect(container.querySelector('.code-editor')).toHaveAttribute('data-language', 'python')
    rerender(<CodeEditor value="x" language="javascript" onChange={vi.fn()} ariaLabel="code" />)
    expect(container.querySelector('.code-editor')).toHaveAttribute('data-language', 'javascript')
    expect(viewOf(container).state.facet(EditorView.editable)).toBe(true)
  })
})
