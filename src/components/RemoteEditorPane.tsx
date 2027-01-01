import { useEffect, useMemo, useRef, useState } from 'react'
import { emit } from '@tauri-apps/api/event'
import {
  AlertTriangle,
  Check,
  FilePenLine,
  Loader2,
  RefreshCw,
  Save,
  X,
} from 'lucide-react'
import type { EditorTab } from '../store/editorStore'
import { api, normalizeError } from '../lib/api'
import { useToasts } from '../store/toastStore'
import { cn, formatBytes } from '../lib/utils'
import { Button } from './ui'

interface RemoteEditorPaneProps {
  tab: EditorTab
  active: boolean
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
}

export function RemoteEditorPane({
  tab,
  active,
  onDirtyChange,
  onRequestClose,
}: RemoteEditorPaneProps) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [lineEnding, setLineEnding] = useState<'LF' | 'CRLF'>('LF')
  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [modified, setModified] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLPreElement>(null)
  const addToast = useToasts((state) => state.add)
  const dirty = content !== savedContent
  const fileName = tab.name
  const lineCount = useMemo(() => content.split('\n').length, [content])
  const gutter = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => String(index + 1)).join('\n'),
    [lineCount],
  )

  const applyContent = (result: { content: string; modified?: number | null }) => {
    setLineEnding(result.content.includes('\r\n') ? 'CRLF' : 'LF')
    const normalized = result.content.replace(/\r\n/g, '\n')
    setContent(normalized)
    setSavedContent(normalized)
    setModified(result.modified ?? null)
    setConflict(false)
    setError(null)
    setLoadError(null)
  }

  const load = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await api.sftpReadFile(tab.sessionId, tab.path)
      applyContent(result)
    } catch (loadFailure) {
      setLoadError(normalizeError(loadFailure).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setLoading(true)
    setLoadError(null)
    setContent('')
    setSavedContent('')
    void load()
    // The tab identity is the unit of loading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.sessionId, tab.path])

  useEffect(() => {
    onDirtyChange(dirty)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty])

  useEffect(() => {
    if (!active || loading || loadError) return
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [active, loading, loadError])

  const updateCursor = () => {
    const textarea = textareaRef.current
    if (!textarea) return
    const before = textarea.value.slice(0, textarea.selectionStart)
    const lines = before.split('\n')
    setCursor({
      line: lines.length,
      column: (lines[lines.length - 1]?.length ?? 0) + 1,
    })
  }

  const save = async (force = false) => {
    if (saving || (!dirty && !force) || loading || loadError) return
    setSaving(true)
    setError(null)
    const contentToSave =
      lineEnding === 'CRLF' ? content.replace(/\n/g, '\r\n') : content
    try {
      const result = await api.sftpWriteFile(
        tab.sessionId,
        tab.path,
        contentToSave,
        force ? null : modified,
      )
      setSavedContent(content)
      setModified(result.modified ?? null)
      setConflict(false)
      addToast({
        kind: 'success',
        title: 'File saved',
        message: `${fileName} · ${formatBytes(result.size)}`,
      })
      void emit('editor://saved', { sessionId: tab.sessionId, path: tab.path }).catch(
        () => undefined,
      )
    } catch (saveError) {
      const parsed = normalizeError(saveError)
      if (parsed.code === 'FILE_CHANGED') {
        setConflict(true)
      } else {
        setError(parsed.message)
      }
    } finally {
      setSaving(false)
    }
  }

  const reload = async () => {
    setReloading(true)
    setError(null)
    try {
      const result = await api.sftpReadFile(tab.sessionId, tab.path)
      applyContent(result)
      addToast({ kind: 'info', title: 'Reloaded from server', message: fileName })
    } catch (reloadError) {
      setError(normalizeError(reloadError).message)
    } finally {
      setReloading(false)
    }
  }

  const insertTab = () => {
    const textarea = textareaRef.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const next = `${content.slice(0, start)}  ${content.slice(end)}`
    setContent(next)
    window.requestAnimationFrame(() => {
      textarea.selectionStart = start + 2
      textarea.selectionEnd = start + 2
      updateCursor()
    })
  }

  return (
    <section className={cn('remote-editor-pane', active && 'is-active')} aria-hidden={!active}>
      <header className="remote-editor-pathbar">
        <span className="remote-editor-pathbar__icon">
          <FilePenLine size={14} />
        </span>
        <div className="remote-editor-pathbar__copy">
          <strong>{fileName}</strong>
          <span title={tab.path}>
            {tab.sessionTitle} · <code>{tab.path}</code>
          </span>
        </div>
        <span className={cn('remote-editor-state', dirty ? 'is-dirty' : 'is-saved')}>
          {dirty ? 'Unsaved changes' : 'Saved on server'}
        </span>
        <button
          className="remote-editor-icon"
          onClick={() => void reload()}
          disabled={loading || reloading || saving}
          title="Reload from server"
        >
          <RefreshCw size={14} className={cn(reloading && 'spin')} />
        </button>
        <button
          className="remote-editor-icon"
          onClick={onRequestClose}
          title="Close this file"
        >
          <X size={15} />
        </button>
      </header>

      {conflict && (
        <div className="editor-conflict">
          <AlertTriangle size={15} />
          <div>
            <strong>This file changed on the server</strong>
            <span>Reload the server copy, or overwrite it with your changes.</span>
          </div>
          <div className="editor-conflict__actions">
            <Button variant="secondary" size="sm" onClick={() => void reload()} loading={reloading}>
              Reload
            </Button>
            <Button variant="danger" size="sm" onClick={() => void save(true)} loading={saving}>
              Overwrite
            </Button>
          </div>
        </div>
      )}
      {error && (
        <div className="editor-conflict is-error">
          <AlertTriangle size={15} />
          <div>
            <strong>Could not save the file</strong>
            <span>{error}</span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="remote-editor-state">
          <Loader2 size={22} className="spin" />
          <span>Opening {fileName}…</span>
        </div>
      ) : loadError ? (
        <div className="remote-editor-state is-error">
          <AlertTriangle size={24} />
          <strong>Could not open this file</strong>
          <span>{loadError}</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw size={13} /> Try again
          </Button>
        </div>
      ) : (
        <div className="editor-code remote-editor-code">
          <pre ref={gutterRef} className="editor-gutter" aria-hidden="true">
            {gutter}
          </pre>
          <textarea
            ref={textareaRef}
            className="editor-textarea"
            value={content}
            onChange={(event) => {
              setContent(event.target.value)
              setError(null)
            }}
            onScroll={(event) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = event.currentTarget.scrollTop
              }
            }}
            onSelect={updateCursor}
            onClick={updateCursor}
            onKeyUp={updateCursor}
            onKeyDown={(event) => {
              if (event.key === 'Tab') {
                event.preventDefault()
                insertTab()
              }
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                event.preventDefault()
                void save()
              }
            }}
            spellCheck={false}
            wrap="off"
            aria-label={`Editing ${fileName}`}
          />
        </div>
      )}

      <footer className="remote-editor-statusbar">
        <span>UTF-8</span>
        <span>{lineEnding}</span>
        <span>Spaces: 2</span>
        <span className="foot-sep" />
        <span>Ln {cursor.line}, Col {cursor.column}</span>
        <span className="foot-sep" />
        <span>
          {formatBytes(
            new TextEncoder().encode(
              lineEnding === 'CRLF' ? content.replace(/\n/g, '\r\n') : content,
            ).length,
          )}
        </span>
        <span className="foot-sep" />
        <span>{lineCount.toLocaleString()} lines</span>
        <span className="remote-editor-statusbar__spacer" />
        <span className={cn('remote-editor-state', dirty ? 'is-dirty' : 'is-saved')}>
          {dirty ? (
            <>
              <span className="dirty-dot" /> Unsaved
            </>
          ) : (
            <>
              <Check size={12} /> Saved
            </>
          )}
        </span>
        <Button variant="ghost" size="sm" onClick={onRequestClose}>
          Close
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() => void save()}
          loading={saving}
          disabled={!dirty || saving || loading || Boolean(loadError)}
        >
          <Save size={14} /> Save
        </Button>
      </footer>
    </section>
  )
}
