import { useEffect, useState } from 'react'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import {
  Check,
  ClipboardCopy,
  Eye,
  EyeOff,
  Fingerprint,
  FolderOpen,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type { GeneratedKey } from '../types'
import { api, normalizeError } from '../lib/api'
import { useToasts } from '../store/toastStore'
import { cn } from '../lib/utils'
import { Button, Field, Modal } from './ui'

type KeyType = 'ed25519' | 'rsa' | 'ecdsa'

const KEY_TYPES: Array<{
  id: KeyType
  label: string
  detail: string
  tagline: string
}> = [
  {
    id: 'ed25519',
    label: 'Ed25519',
    detail: 'Recommended',
    tagline: 'Fast, compact and modern. Supported by current OpenSSH servers.',
  },
  {
    id: 'rsa',
    label: 'RSA',
    detail: '3072-bit',
    tagline: 'Use when an older server or appliance does not support Ed25519.',
  },
  {
    id: 'ecdsa',
    label: 'ECDSA',
    detail: 'P-256',
    tagline: 'A compact NIST curve option for compatible servers.',
  },
]

export function KeyGeneratorModal({
  open,
  onClose,
  onUseKey,
  defaultComment,
}: {
  open: boolean
  onClose: () => void
  onUseKey?: (privatePath: string, passphrase: string) => void
  defaultComment?: string
}) {
  const [keyType, setKeyType] = useState<KeyType>('ed25519')
  const [comment, setComment] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [privatePath, setPrivatePath] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<GeneratedKey | null>(null)
  const addToast = useToasts((state) => state.add)

  useEffect(() => {
    if (!open) return
    setResult(null)
    setError(null)
    setGenerating(false)
    setShowPassphrase(false)
    setPassphrase('')
    setConfirm('')
    setComment(defaultComment ?? '')
    void api.getHomeDir().then((home) => {
      const separator = home.includes('\\') ? '\\' : '/'
      setPrivatePath(
        (current) => current || `${home}${separator}.ssh${separator}id_ed25519`,
      )
    })
  }, [open, defaultComment])

  const choosePath = async () => {
    const selected = await saveDialog({
      title: 'Save private key',
      defaultPath: privatePath || 'id_ed25519',
      filters: [{ name: 'All files', extensions: ['*'] }],
    })
    if (typeof selected === 'string') setPrivatePath(selected)
  }

  const generate = async () => {
    if (!privatePath.trim()) {
      setError('Choose where to save the private key.')
      return
    }
    if (passphrase !== confirm) {
      setError('The passphrase confirmation does not match.')
      return
    }
    setGenerating(true)
    setError(null)
    try {
      const key = await api.generateSshKey({
        keyType,
        comment: comment.trim() || null,
        passphrase: passphrase || null,
        privatePath: privatePath.trim(),
      })
      setResult(key)
      addToast({
        kind: 'success',
        title: 'SSH key generated',
        message: `${key.keyType} · ${key.fingerprint}`,
      })
    } catch (generateError) {
      setError(normalizeError(generateError).message)
    } finally {
      setGenerating(false)
    }
  }

  const copyPublicKey = () => {
    if (!result) return
    void api.clipboardWriteText(result.publicKey).then(() =>
      addToast({ kind: 'success', title: 'Public key copied' }),
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={
        <span className="modal-title-with-icon">
          <span className="brand-icon">
            <KeyRound size={18} />
          </span>
          Generate SSH key
        </span>
      }
      description="Create an OpenSSH key pair. The private key never leaves this computer."
      footer={
        result ? (
          <>
            <span className="modal__footer-note">
              <ShieldCheck size={13} /> Saved to {result.privatePath}
            </span>
            <div className="modal__footer-actions">
              {onUseKey && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    onUseKey(result.privatePath, passphrase)
                    onClose()
                  }}
                >
                  Use this key
                </Button>
              )}
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="modal__footer-note">
              <ShieldCheck size={13} /> {passphrase ? 'Passphrase encrypted' : 'No passphrase'}
            </span>
            <div className="modal__footer-actions">
              <Button variant="ghost" onClick={onClose} disabled={generating}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => void generate()}
                loading={generating}
                disabled={generating || !privatePath.trim()}
              >
                <Sparkles size={15} />
                Generate key
              </Button>
            </div>
          </>
        )
      }
    >
      {result ? (
        <div className="keygen-result">
          <div className="keygen-success">
            <span className="keygen-success__icon">
              <Check size={21} strokeWidth={2.5} />
            </span>
            <div>
              <strong>Key pair created</strong>
              <span>
                {result.keyType === 'ed25519'
                  ? 'Ed25519'
                  : result.keyType === 'rsa'
                    ? 'RSA 3072-bit'
                    : 'ECDSA P-256'}
                {result.encrypted ? ' · passphrase protected' : ' · no passphrase'}
              </span>
            </div>
          </div>

          <div className="keygen-paths">
            <div>
              <span>Private key</span>
              <code>{result.privatePath}</code>
            </div>
            <div>
              <span>Public key</span>
              <code>{result.publicPath}</code>
            </div>
          </div>

          <div className="fingerprint-box">
            <div className="fingerprint-box__top">
              <Fingerprint size={14} />
              <span>SHA256 fingerprint</span>
            </div>
            <code>{result.fingerprint}</code>
          </div>

          <div className="keygen-public">
            <div className="keygen-public__head">
              <span>Public key — add this to the server</span>
              <button onClick={copyPublicKey}>
                <ClipboardCopy size={13} /> Copy
              </button>
            </div>
            <pre>{result.publicKey}</pre>
          </div>

          <div className="keygen-note">
            <ShieldCheck size={14} />
            <span>
              Install the public key in <code>~/.ssh/authorized_keys</code> on the server. Keep the
              private key private. The key is in OpenSSH format.
            </span>
          </div>
        </div>
      ) : (
        <div className="keygen-form">
          <div className="keygen-types">
            {KEY_TYPES.map((type) => (
              <button
                key={type.id}
                type="button"
                className={cn('keygen-type', keyType === type.id && 'is-selected')}
                onClick={() => setKeyType(type.id)}
              >
                <span className="keygen-type__top">
                  <strong>{type.label}</strong>
                  <em>{type.detail}</em>
                </span>
                <span>{type.tagline}</span>
                {keyType === type.id && <Check size={13} className="keygen-type__check" />}
              </button>
            ))}
          </div>

          <Field
            label="Key comment"
            hint="Optional — usually user@host"
            htmlFor="keygen-comment"
          >
            <input
              id="keygen-comment"
              className="input"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="afandi@bwssh"
            />
          </Field>

          <div className="form-grid form-grid--two">
            <Field label="Passphrase" hint="Recommended" htmlFor="keygen-passphrase">
              <div className="password-input">
                <KeyRound size={15} />
                <input
                  id="keygen-passphrase"
                  className="input"
                  type={showPassphrase ? 'text' : 'password'}
                  value={passphrase}
                  onChange={(event) => setPassphrase(event.target.value)}
                  placeholder="Optional"
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="input-icon-action"
                  onClick={() => setShowPassphrase((visible) => !visible)}
                  aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                >
                  {showPassphrase ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </Field>
            <Field label="Confirm passphrase" htmlFor="keygen-confirm">
              <input
                id="keygen-confirm"
                className="input"
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                placeholder="Repeat passphrase"
                autoComplete="new-password"
              />
            </Field>
          </div>

          <Field
            label="Save private key as"
            hint="The public .pub file is created beside it"
            htmlFor="keygen-path"
          >
            <div className="input-with-action">
              <input
                id="keygen-path"
                className="input"
                value={privatePath}
                onChange={(event) => setPrivatePath(event.target.value)}
                placeholder="C:\Users\you\.ssh\id_ed25519"
                spellCheck={false}
              />
              <button type="button" onClick={() => void choosePath()}>
                <FolderOpen size={15} /> Choose
              </button>
            </div>
          </Field>

          {error && (
            <div className="form-error">
              <KeyRound size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="keygen-note">
            <ShieldCheck size={14} />
            <span>
              bwSSH creates OpenSSH keys, not PuTTY <code>.ppk</code> files. Use PuTTYgen only if
              you need to convert a key for PuTTY.
            </span>
          </div>
          {generating && (
            <div className="keygen-generating">
              <Loader2 size={16} className="spin" />
              Generating a cryptographically secure key…
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
