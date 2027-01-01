import { AlertTriangle, Trash2 } from 'lucide-react'
import { Button, Modal } from './ui'
import type { Profile } from '../types'

export function ConfirmDialog({
  profile,
  onCancel,
  onConfirm,
  loading,
}: {
  profile: Profile | null
  onCancel: () => void
  onConfirm: () => void
  loading?: boolean
}) {
  if (!profile) return null
  return (
    <Modal
      open
      onClose={onCancel}
      size="sm"
      title={
        <span className="modal-title-with-icon">
          <span className="danger-icon">
            <AlertTriangle size={18} />
          </span>
          Delete connection?
        </span>
      }
      description={`"${profile.name}" and its saved credentials will be removed from this computer.`}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Keep it
          </Button>
          <Button variant="danger" onClick={onConfirm} loading={loading}>
            <Trash2 size={15} />
            Delete connection
          </Button>
        </>
      }
    >
      <div className="confirm-note">
        <p>
          The remote server is not touched. Only the local profile and its entry in Windows
          Credential Manager are removed. Any open sessions for this connection will close.
        </p>
      </div>
    </Modal>
  )
}
