import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, FilePenLine, Loader2, RefreshCw, Save } from 'lucide-react'
import type { RemoteFileContent, SessionTab } from '../types'
import { api, normalizeError } from '../lib/api'
import { useToasts } from '../store/toastStore'
import { formatBytes } from '../lib/utils'
import { Button, Modal } from './ui'

interface FileEditorProps {
  tab: SessionTab
  initial: RemoteFileContent
  onClose: () => void
  onSaved: () => void
}

export function FileEditor({ tab, initial, onClose, onSaved }: FileEditorProps) {
  const [lineEnding, setLineEnding] = useState<'LF' | 'CRLF'>(
    initial.content.includes('\r\n') ? 'CRLF' : 'LF',
  )
  const [content, setContent] = useState(() => initial.content.replace(/\r\n/g, '\n'))
  const [savedContent, setSavedContent] = useState(() =>
    initial.content.replace(/\r\n/g, '\n'),
  )
  const [modified, setModified] = useState<number | null>(initial.modified ?? null)
  const [saving, setSaving] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, column: 1 })
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const gutterRef = useRef<HTMLPreElement>(null)
  const addToast = useToasts((state) => state.add)
  const dirty = content !== savedContent
  const fileName = initial.path.split('/').pop() ?? initial.path
  const lineCount = useMemo(() => content.split('\n').length, [content])
  const gutter = useMemo(
    () => Array.from({ length: lineCount }, (_, index) => String(index + 1)).join('\n'),
    [lineCount],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 80)
    return () => window.clearTimeout(timer)
  }, [])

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

  const requestClose = () => {
    if (dirty) {
      setConfirmDiscard(true)
      return
    }
    onClose()
  }

  const save = async (force = false) => {
    if (saving || (!dirty && !force)) return
    setSaving(true)
    setError(null)
    const contentToSave =
      lineEnding === 'CRLF' ? content.replace(/\n/g, '\r\n') : content
    try {
      const result = await api.sftpWriteFile(
        tab.id,
        initial.path,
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
      onSaved()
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
      const result = await api.sftpReadFile(tab.id, initial.path)
      setLineEnding(result.content.includes('\r\n') ? 'CRLF' : 'LF')
      setContent(result.content.replace(/\r\n/g, '\n'))
      setSavedContent(result.content.replace(/\r\n/g, '\n'))
      setModified(result.modified ?? null)
      setConflict(false)
      setConfirmDiscard(false)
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
    <Modal
      open
      onClose={requestClose}
      size="xl"
      className="editor-modal"
      title={
        <span className="modal-title-with-icon">
          <span className="brand-icon">
            <FilePenLine size={18} />
          </span>
          Edit {fileName}
        </span>
      }
      description={initial.path}
      footer={
        confirmDiscard ? (
          <>
            <span className="editor-footer-warning">
              <AlertTriangle size={13} /> Unsaved changes will be lost.
            </span>
            <div className="modal__footer-actions">
              <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>
                Keep editing
              </Button>
              <Button variant="danger" onClick={onClose}>
                Discard & close
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="editor-footer-status">
              {dirty ? (
                <>
                  <span className="dirty-dot" /> Unsaved changes
                </>
              ) : (
                <>
                  <Check size={13} /> Saved to server
                </>
              )}
              <span className="foot-sep" />
              Ln {cursor.line}, Col {cursor.column}
              <span className="foot-sep" />
              <span>
                {formatBytes(
                  new TextEncoder().encode(
                    lineEnding === 'CRLF' ? content.replace(/\n/g, '\r\n') : content,
                  ).length,
                )}
              </span>
            </span>
            <div className="modal__footer-actions">
              <Button variant="ghost" onClick={requestClose} disabled={saving}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={() => void save()}
                loading={saving}
                disabled={!dirty || saving}
              >
                <Save size={15} />
                Save
              </Button>
            </div>
          </>
        )
      }
    >
      <div className="editor-shell">
        {(conflict || error) && (
          <div className={conflict ? 'editor-conflict' : 'editor-conflict is-error'}>
            <AlertTriangle size={15} />
            <div>
              <strong>
                {conflict ? 'This file changed on the server' : 'Could not save the file'}
              </strong>
              <span>
                {conflict
                  ? 'Reload the server copy, or overwrite it with your changes.'
                  : error}
              </span>
            </div>
            {conflict && (
              <div className="editor-conflict__actions">
                <Button variant="secondary" size="sm" onClick={() => void reload()} loading={reloading}>
                  <RefreshCw size={13} /> Reload
                </Button>
                <Button variant="danger" size="sm" onClick={() => void save(true)} loading={saving}>
                  Overwrite
                </Button>
              </div>
            )}
          </div>
        )}
        <div className="editor-code">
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
        <div className="editor-statusbar">
          <span>UTF-8</span>
          <span>{lineEnding}</span>
          <span>Spaces: 2</span>
          <span className="editor-statusbar__spacer" />
          <span>{lineCount.toLocaleString()} lines</span>
          {reloading && <Loader2 size={12} className="spin" />}
        </div>
      </div>
    </Modal>
  )
}
