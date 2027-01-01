import { useState } from 'react'
import { Copy, Fingerprint, KeyRound, ShieldAlert } from 'lucide-react'
import type { HostKeyInfo } from '../types'
import { Button, Modal } from './ui'
import { useToasts } from '../store/toastStore'

export function HostKeyDialog({
  open,
  hostKey,
  loading,
  onTrust,
  onCancel,
}: {
  open: boolean
  hostKey: HostKeyInfo | null
  loading?: boolean
  onTrust: () => void
  onCancel: () => void
}) {
  const addToast = useToasts((state) => state.add)
  if (!hostKey) return null
  const changed = hostKey.changed
  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="md"
      className="host-key-modal"
      title={
        <span className="modal-title-with-icon">
          <span className={changed ? 'danger-icon' : 'brand-icon'}>
            <ShieldAlert size={19} />
          </span>
          {changed ? 'This server has changed identity' : 'Verify this server'}
        </span>
      }
      description={
        changed
          ? 'The key presented now does not match the one you trusted before. This can be normal after a reinstall, or a sign of interception.'
          : 'bwSSH has not connected to this server before. Check the fingerprint before you share any credentials.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button variant={changed ? 'danger' : 'primary'} onClick={onTrust} loading={loading}>
            {changed ? 'Replace key & connect' : 'Trust & connect'}
          </Button>
        </>
      }
    >
      <div className="host-key">
        <div className="host-key__host">
          <span className="host-key__host-icon">
            <KeyRound size={18} />
          </span>
          <div>
            <strong>{hostKey.host}</strong>
            <span>
              port {hostKey.port} · {hostKey.keyType}
            </span>
          </div>
          <span className={changed ? 'state-pill is-warning' : 'state-pill'}>
            {changed ? 'Key changed' : 'New host'}
          </span>
        </div>

        <div className="fingerprint-box">
          <div className="fingerprint-box__top">
            <Fingerprint size={14} />
            <span>SHA256 fingerprint</span>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(hostKey.fingerprint)
                addToast({ kind: 'success', title: 'Fingerprint copied' })
              }}
            >
              <Copy size={12} /> Copy
            </button>
          </div>
          <code>{hostKey.fingerprint}</code>
        </div>

        {changed && hostKey.previousFingerprint && (
          <div className="fingerprint-box fingerprint-box--old">
            <div className="fingerprint-box__top">
              <span>Previously trusted</span>
            </div>
            <code>{hostKey.previousFingerprint}</code>
          </div>
        )}

        <div className="host-key__note">
          <ShieldAlert size={15} />
          <p>
            {changed
              ? 'Only replace the key if you know why it changed. If not, cancel and check with the server administrator.'
              : 'If this fingerprint matches what your administrator or hosting provider published, it is safe to continue.'}
          </p>
        </div>
      </div>
    </Modal>
  )
}
