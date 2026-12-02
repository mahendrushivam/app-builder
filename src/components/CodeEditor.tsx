import { useEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { indentWithTab } from '@codemirror/commands'
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { python } from '@codemirror/lang-python'
import { javascript } from '@codemirror/lang-javascript'
import { tags } from '@lezer/highlight'
import type { ScriptLanguage } from '../api/types'

export interface CodeEditorProps {
  value: string
  language: ScriptLanguage
  onChange: (value: string) => void
  /** Accessible name of the editing area, e.g. "Code of fetch.py". */
  ariaLabel: string
  /** id of an element describing the editor (keyboard hint, size). */
  describedBy?: string
}

// Matches the app's dark tokens (src/styles.css).
const theme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg)',
      color: 'var(--text)',
      fontSize: '13px',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      minHeight: '320px',
    },
    '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '1px' },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: '1.55' },
    '.cm-content': { caretColor: 'var(--accent)', padding: '10px 0' },
    '.cm-gutters': {
      backgroundColor: 'var(--panel)',
      color: 'var(--muted)',
      border: 'none',
      borderRight: '1px solid var(--border)',
      borderRadius: '8px 0 0 8px',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(91, 140, 255, 0.06)' },
    '.cm-activeLineGutter': { backgroundColor: 'rgba(91, 140, 255, 0.1)', color: 'var(--text)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(91, 140, 255, 0.3)',
    },
    '.cm-cursor': { borderLeftColor: 'var(--accent)' },
    '.cm-tooltip': { backgroundColor: 'var(--panel-alt)', border: '1px solid var(--border-strong)', color: 'var(--text)' },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
    '.cm-panels': { backgroundColor: 'var(--panel-alt)', color: 'var(--text)' },
    '.cm-searchMatch': { backgroundColor: 'rgba(245, 185, 66, 0.25)' },
    '.cm-matchingBracket': { backgroundColor: 'rgba(62, 207, 142, 0.2)', outline: 'none' },
  },
  { dark: true },
)

const highlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.definitionKeyword, tags.moduleKeyword], color: '#c792ea' },
  { tag: [tags.string, tags.special(tags.string)], color: '#a5d6a7' },
  { tag: [tags.number, tags.bool, tags.null], color: '#f5b942' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#6b7386', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#82aaff' },
  { tag: [tags.definition(tags.variableName), tags.className], color: '#ffcb8b' },
  { tag: [tags.propertyName], color: '#9db7ff' },
  { tag: [tags.operator, tags.punctuation], color: '#b9becb' },
])

const LANGUAGE = {
  python: () => [python(), indentUnit.of('    '), EditorState.tabSize.of(4)],
  javascript: () => [javascript(), indentUnit.of('  '), EditorState.tabSize.of(2)],
}

/**
 * CodeMirror 6 editor for connector scripts (Python / JavaScript): syntax
 * highlighting, line numbers, bracket matching, search, undo history and
 * autocompletion. Tab indents; per CodeMirror's accessibility guidance,
 * pressing Esc then Tab moves focus out of the editor.
 */
export default function CodeEditor({ value, language, onChange, ariaLabel, describedBy }: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const languageRef = useRef(new Compartment())
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  // Create the editor once; later prop changes are applied as transactions.
  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          languageRef.current.of(LANGUAGE[language]()),
          theme,
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            'aria-label': ariaLabel,
            ...(describedBy ? { 'aria-describedby': describedBy } : {}),
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // Intentionally mount-only: value/language updates are handled below.
  }, [])

  // External value changes (discard, reload, restore) replace the document.
  useEffect(() => {
    const view = viewRef.current
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
    }
  }, [value])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: languageRef.current.reconfigure(LANGUAGE[language]()) })
  }, [language])

  return <div ref={hostRef} className="code-editor" data-language={language} />
}
