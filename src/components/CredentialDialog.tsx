import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react'
import type { Profile } from '../types'
import { Button, Modal } from './ui'
import { endpointFor } from '../lib/utils'

export interface CredentialRequest {
  profile: Profile
  kind: 'password' | 'passphrase'
  reason?: string
}

export function CredentialDialog({
  request,
  onCancel,
  onSubmit,
}: {
  request: CredentialRequest | null
  onCancel: () => void
  onSubmit: (value: string, remember: boolean) => Promise<void>
}) {
  const [value, setValue] = useState('')
  const [remember, setRemember] = useState(true)
  const [visible, setVisible] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!request) return
    setValue('')
    setRemember(true)
    setVisible(false)
    setError(null)
    setLoading(false)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 90)
    return () => window.clearTimeout(timer)
  }, [request])

  if (!request) return null
  const { profile, kind } = request
  const isPassphrase = kind === 'passphrase'

  const submit = async () => {
    if (!value) return
    setLoading(true)
    setError(null)
    try {
      await onSubmit(value, remember)
    } catch (submitError) {
      setError(
        submitError && typeof submitError === 'object' && 'message' in submitError
          ? String((submitError as { message: unknown }).message)
          : 'The connection could not be opened.',
      )
      setLoading(false)
    }
  }

  return (
    <Modal
      open
      onClose={onCancel}
      size="sm"
      className="credential-modal"
      title={
        <span className="modal-title-with-icon">
          <span className="brand-icon">
            {isPassphrase ? <KeyRound size={18} /> : <LockKeyhole size={18} />}
          </span>
          {isPassphrase ? 'Unlock private key' : 'Sign in'}
        </span>
      }
      description={request.reason || (isPassphrase ? 'This key is protected by a passphrase.' : 'Enter the password for this connection.')}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void submit()}
            loading={loading}
            disabled={!value || loading}
            className="primary-focus"
          >
            {isPassphrase ? 'Unlock & connect' : 'Connect'}
          </Button>
        </>
      }
    >
      <div className="credential-target">
        <span className="credential-target__icon">
          <LockKeyhole size={17} />
        </span>
        <div>
          <strong>{profile.name}</strong>
          <span>{endpointFor(profile)}</span>
        </div>
      </div>

      <div className="field">
        <div className="field__top">
          <label className="field__label">{isPassphrase ? 'Passphrase' : 'Password'}</label>
          <span className="field__hint">{profile.username ? `as ${profile.username}` : undefined}</span>
        </div>
        <div className="password-input password-input--large">
          <KeyRound size={16} />
          <input
            ref={inputRef}
            className="input"
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submit()
              }
            }}
            placeholder={isPassphrase ? 'Private key passphrase' : 'Password'}
            autoComplete="current-password"
          />
          <button
            type="button"
            className="input-icon-action"
            onClick={() => setVisible((current) => !current)}
            aria-label={visible ? 'Hide' : 'Show'}
          >
            {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {error && <p className="field__error">{error}</p>}
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          checked={remember}
          onChange={(event) => setRemember(event.target.checked)}
        />
        <span className="check-row__box">✓</span>
        <span>
          <strong>Remember in Windows Credential Manager</strong>
          <small>You can remove it any time from the connection settings.</small>
        </span>
      </label>

      <div className="credential-privacy">
        <ShieldCheck size={13} />
        <span>The secret is stored by the operating system, never in bwSSH's database.</span>
      </div>
    </Modal>
  )
}
