import { useState } from 'react'
import {
  Braces,
  Check,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type { SessionTab } from '../types'
import { api, isDesktop } from '../lib/api'
import { textToBase64 } from '../lib/utils'
import { useSnippets, type Snippet } from '../store/snippetStore'
import { useToasts } from '../store/toastStore'
import { Button, Modal } from './ui'

interface SnippetsModalProps {
  open: boolean
  onClose: () => void
  tab?: SessionTab | null
}

const EMPTY_DRAFT = { name: '', command: '', runWithEnter: true }

export function SnippetsModal({ open, onClose, tab }: SnippetsModalProps) {
  const snippets = useSnippets((state) => state.snippets)
  const addSnippet = useSnippets((state) => state.add)
  const updateSnippet = useSnippets((state) => state.update)
  const removeSnippet = useSnippets((state) => state.remove)
  const addToast = useToasts((state) => state.add)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState(EMPTY_DRAFT)

  const canRun = Boolean(
    tab && tab.status === 'connected' && tab.capabilities.terminal && isDesktop,
  )

  const run = (snippet: Snippet) => {
    if (!tab || !canRun) return
    const command = snippet.runWithEnter ? `${snippet.command}\r` : snippet.command
    void api
      .write(tab.id, textToBase64(command))
      .then(() => {
        addToast({
          kind: 'success',
          title: 'Snippet sent',
          message: snippet.name,
        })
        onClose()
      })
      .catch(() => {
        addToast({
          kind: 'error',
          title: 'Snippet could not run',
          message: 'The session may have closed.',
        })
      })
  }

  const startNew = () => {
    setEditing('new')
    setDraft(EMPTY_DRAFT)
  }

  const startEdit = (snippet: Snippet) => {
    setEditing(snippet.id)
    setDraft({
      name: snippet.name,
      command: snippet.command,
      runWithEnter: snippet.runWithEnter,
    })
  }

  const save = () => {
    if (!draft.name.trim() || !draft.command.trim()) return
    if (editing === 'new') {
      addSnippet({
        name: draft.name.trim(),
        command: draft.command.trim(),
        runWithEnter: draft.runWithEnter,
      })
      addToast({ kind: 'success', title: 'Snippet saved', message: draft.name.trim() })
    } else if (editing) {
      updateSnippet(editing, {
        name: draft.name.trim(),
        command: draft.command.trim(),
        runWithEnter: draft.runWithEnter,
      })
      addToast({ kind: 'success', title: 'Snippet updated', message: draft.name.trim() })
    }
    setEditing(null)
    setDraft(EMPTY_DRAFT)
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Snippets"
      description={
        canRun
          ? 'Run a saved command in this terminal, or keep a reusable library.'
          : 'Reusable commands for your terminals. Open a connected shell to run them.'
      }
      footer={
        <>
          <span className="modal__footer-note">
            <Braces size={13} /> {snippets.length} saved
          </span>
          <Button variant="secondary" onClick={startNew}>
            <Plus size={14} /> New snippet
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {editing && (
        <div className="snippet-editor">
          <div className="form-grid form-grid--two">
            <div className="field">
              <label className="field__label" htmlFor="snippet-name">
                Name
              </label>
              <input
                id="snippet-name"
                className="input"
                autoFocus
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder="Check disk space"
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="snippet-command">
                Command
              </label>
              <input
                id="snippet-command"
                className="input input--mono"
                value={draft.command}
                onChange={(event) => setDraft({ ...draft, command: event.target.value })}
                placeholder="df -h"
                spellCheck={false}
              />
            </div>
          </div>
          <label className="checkbox-line">
            <input
              type="checkbox"
              checked={draft.runWithEnter}
              onChange={(event) =>
                setDraft({ ...draft, runWithEnter: event.target.checked })
              }
            />
            <span>Press Enter after sending the command</span>
          </label>
          <div className="snippet-editor__actions">
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>
              <X size={13} /> Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={save}
              disabled={!draft.name.trim() || !draft.command.trim()}
            >
              <Check size={13} /> Save snippet
            </Button>
          </div>
        </div>
      )}

      <div className="snippet-list">
        {snippets.length === 0 && (
          <div className="snippet-empty">
            <Braces size={22} />
            <strong>No snippets yet</strong>
            <span>Save the commands you type again and again.</span>
            <Button variant="secondary" size="sm" onClick={startNew}>
              <Plus size={13} /> Create the first one
            </Button>
          </div>
        )}
        {snippets.map((snippet) => (
          <div className="snippet-row" key={snippet.id}>
            <span className="snippet-row__icon">
              <Braces size={15} />
            </span>
            <div className="snippet-row__copy">
              <strong>{snippet.name}</strong>
              <code>{snippet.command}</code>
            </div>
            <div className="snippet-row__actions">
              <button
                className="snippet-run"
                onClick={() => run(snippet)}
                disabled={!canRun}
                title={canRun ? 'Run in this terminal' : 'Open a connected shell first'}
              >
                <Play size={12} /> Run
              </button>
              <button onClick={() => startEdit(snippet)} title="Edit snippet">
                <Pencil size={13} />
              </button>
              <button
                className="is-danger"
                onClick={() => removeSnippet(snippet.id)}
                title="Delete snippet"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}
