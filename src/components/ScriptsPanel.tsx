import { Suspense, lazy, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, EmptyState, Input, Menu, Skeleton } from '../ui'
import type { DraftScript } from '../lib/connectorChanges'
import {
  MAX_SCRIPTS,
  MAX_SCRIPT_BYTES,
  byteSize,
  languageFromFilename,
  nextFilename,
  scriptProblems,
  scriptTemplate,
} from '../lib/scripts'
import { makeId } from '../storage'
import { saveBlob } from '../download'
import type { ScriptLanguage } from '../api/types'
import type { Parameter } from '../types'

// CodeMirror is only downloaded when someone opens the Scripts tab.
const CodeEditor = lazy(() => import('./CodeEditor'))

interface ScriptsPanelProps {
  scripts: DraftScript[]
  onChange: (scripts: DraftScript[]) => void
  connectorName: string
  endpoint: string
  parameters: Parameter[]
}

const LANGUAGE_LABEL: Record<ScriptLanguage, string> = { python: 'Python', javascript: 'JavaScript' }

/**
 * Python / JavaScript files shipped with the connector (ZIP: scripts/…).
 * Part of the draft: saved (and versioned) with everything else.
 */
export default function ScriptsPanel({ scripts, onChange, connectorName, endpoint, parameters }: ScriptsPanelProps) {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState<string | null>(scripts[0]?.id ?? null)
  const selected = scripts.find((s) => s.id === selectedId) ?? scripts[0] ?? null
  const problems = scriptProblems(scripts)
  const atLimit = scripts.length >= MAX_SCRIPTS

  function add(language: ScriptLanguage) {
    const script: DraftScript = {
      id: makeId(),
      filename: nextFilename(language, scripts),
      language,
      content: scriptTemplate(language, { connectorName, endpoint, parameters }),
    }
    onChange([...scripts, script])
    setSelectedId(script.id)
  }

  function update(id: string, patch: Partial<DraftScript>) {
    onChange(scripts.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  function rename(script: DraftScript, filename: string) {
    // The extension decides the language (.py → Python, .js/.mjs → JavaScript).
    update(script.id, { filename, language: languageFromFilename(filename.trim()) ?? script.language })
  }

  function remove(id: string) {
    const index = scripts.findIndex((s) => s.id === id)
    const rest = scripts.filter((s) => s.id !== id)
    onChange(rest)
    setSelectedId(rest[Math.min(index, rest.length - 1)]?.id ?? null)
  }

  const addMenu = (
    <Menu
      label={<>{t('scripts.add')} ▾</>}
      triggerClassName="btn btn-secondary btn-sm"
      items={(['python', 'javascript'] as const).map((language) => ({
        key: language,
        label: t(`scripts.addLanguage.${language}`),
        onSelect: () => add(language),
        disabled: atLimit,
      }))}
    />
  )

  if (scripts.length === 0) {
    return (
      <section aria-labelledby="scripts-title">
        <div className="section-header">
          <h3 id="scripts-title">{t('scripts.title')}</h3>
          <p className="muted">{t('scripts.description')}</p>
        </div>
        <EmptyState
          title={t('scripts.empty.title')}
          description={t('scripts.empty.description')}
          actions={
            <>
              <Button onClick={() => add('python')}>{t('scripts.addLanguage.python')}</Button>
              <Button onClick={() => add('javascript')}>{t('scripts.addLanguage.javascript')}</Button>
            </>
          }
        />
      </section>
    )
  }

  const size = selected ? byteSize(selected.content) : 0
  const problem = selected ? problems.get(selected.id) : undefined
  const filenameError =
    problem === 'filename' ? t('scripts.errors.filename') : problem === 'duplicate' ? t('scripts.errors.duplicate') : undefined

  return (
    <section aria-labelledby="scripts-title">
      <div className="section-header section-header-row">
        <div>
          <h3 id="scripts-title">{t('scripts.title')}</h3>
          <p className="muted">{t('scripts.description')}</p>
        </div>
        {addMenu}
      </div>

      <div className="scripts-layout">
        <nav className="scripts-files" aria-label={t('scripts.filesLabel')}>
          <ul>
            {scripts.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className={`scripts-file ${selected?.id === s.id ? 'scripts-file-active' : ''}`}
                  aria-current={selected?.id === s.id ? 'true' : undefined}
                  onClick={() => setSelectedId(s.id)}
                >
                  <span className="scripts-file-name">{s.filename || t('scripts.untitled')}</span>
                  <span className="scripts-file-meta">
                    {LANGUAGE_LABEL[s.language]}
                    {problems.has(s.id) && (
                      <span className="scripts-file-problem" title={t('scripts.hasProblem')}>
                        {' '}· ⚠
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted scripts-count">{t('scripts.count', { count: scripts.length, max: MAX_SCRIPTS })}</p>
        </nav>

        {selected && (
          <div className="scripts-editor">
            <div className="scripts-toolbar">
              <Input
                id="script-filename"
                label={t('scripts.filename')}
                value={selected.filename}
                maxLength={100}
                error={filenameError}
                spellCheck={false}
                onChange={(e) => rename(selected, e.target.value)}
              />
              <Badge tone="accent">{LANGUAGE_LABEL[selected.language]}</Badge>
              <div className="scripts-toolbar-actions">
                <Button
                  size="sm"
                  onClick={() =>
                    saveBlob(selected.filename || 'script', new Blob([selected.content], { type: 'text/plain' }))
                  }
                  aria-label={t('scripts.downloadFile', { name: selected.filename })}
                >
                  ⬇ {t('scripts.download')}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => remove(selected.id)}
                  aria-label={t('scripts.removeFile', { name: selected.filename })}
                >
                  {t('scripts.remove')}
                </Button>
              </div>
            </div>

            <Suspense fallback={<Skeleton rows={8} label={t('scripts.loadingEditor')} />}>
              <CodeEditor
                key={selected.id}
                value={selected.content}
                language={selected.language}
                ariaLabel={t('scripts.editorLabel', { name: selected.filename })}
                describedBy="script-editor-help"
                onChange={(content) => update(selected.id, { content })}
              />
            </Suspense>

            <p id="script-editor-help" className="scripts-help">
              <span>{t('scripts.keyboardHint')}</span>
              <span className={problem === 'size' ? 'scripts-size-over' : undefined}>
                {t('scripts.size', { size: (size / 1024).toFixed(1), max: MAX_SCRIPT_BYTES / 1024 })}
              </span>
            </p>
            <p className="scripts-secret-note">🔒 {t('scripts.secretNote')}</p>
          </div>
        )}
      </div>
    </section>
  )
}
