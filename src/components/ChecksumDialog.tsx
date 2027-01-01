import { useEffect, useState } from 'react'
import { CheckCircle2, Clipboard, FileSearch, Loader2, XCircle } from 'lucide-react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import type { LocalChecksum, RemoteChecksum, SessionTab } from '../types'
import { api, isDesktop, normalizeError } from '../lib/api'
import { formatBytes } from '../lib/utils'
import { useToasts } from '../store/toastStore'
import { Button, Modal } from './ui'

interface ChecksumDialogProps {
  tab: SessionTab
  path: string
  name: string
  open: boolean
  onClose: () => void
}

export function ChecksumDialog({ tab, path, name, open, onClose }: ChecksumDialogProps) {
  const [remote, setRemote] = useState<RemoteChecksum | null>(null)
  const [local, setLocal] = useState<LocalChecksum | null>(null)
  const [loading, setLoading] = useState(false)
  const [localLoading, setLocalLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addToast = useToasts((state) => state.add)

  useEffect(() => {
    if (!open) {
      setRemote(null)
      setLocal(null)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    void api
      .sftpChecksum(tab.id, path)
      .then(setRemote)
      .catch((checksumError) => setError(normalizeError(checksumError).message))
      .finally(() => setLoading(false))
  }, [open, tab.id, path])

  const chooseLocal = async () => {
    if (!isDesktop) return
    const selected = await openDialog({ multiple: false, title: 'Choose a local file to compare' })
    if (!selected || Array.isArray(selected)) return
    setLocalLoading(true)
    try {
      setLocal(await api.localChecksum(selected))
    } catch (checksumError) {
      addToast({
        kind: 'error',
        title: 'Could not hash that file',
        message: normalizeError(checksumError).message,
      })
    } finally {
      setLocalLoading(false)
    }
  }

  const match = Boolean(remote && local && remote.sha256 === local.sha256)

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title="SHA-256 checksum"
      description={name}
      footer={
        <>
          <span className="modal__footer-note">
            <FileSearch size={13} /> Compare remote and local copies
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="checksum-loading">
          <Loader2 size={18} className="spin" /> Reading the remote file…
        </div>
      ) : error ? (
        <div className="checksum-error">{error}</div>
      ) : (
        <div className="checksum-layout">
          <div className="checksum-card">
            <span className="checksum-card__label">Remote</span>
            <code>{remote?.sha256 ?? '—'}</code>
            <small>{remote ? formatBytes(remote.size) : ''}</small>
            <button
              onClick={() => {
                if (remote) {
                  void api.clipboardWriteText(remote.sha256)
                  addToast({ kind: 'success', title: 'Remote checksum copied' })
                }
              }}
            >
              <Clipboard size={12} /> Copy
            </button>
          </div>
          <div className="checksum-card">
            <span className="checksum-card__label">Local file</span>
            {local ? (
              <>
                <code>{local.sha256}</code>
                <small>
                  {formatBytes(local.size)} · {local.path.split(/[\\/]/).pop()}
                </small>
              </>
            ) : (
              <span className="checksum-placeholder">No local file selected</span>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void chooseLocal()}
              loading={localLoading}
              disabled={!isDesktop}
            >
              Choose file
            </Button>
          </div>
          {remote && local && (
            <div className={match ? 'checksum-match is-match' : 'checksum-match is-different'}>
              {match ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              <span>{match ? 'These files are identical.' : 'These files are different.'}</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
