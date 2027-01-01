import { useEffect, useRef, useState } from 'react'
import { KeyRound, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react'
import type { AppInfo } from '../types'
import { api, normalizeError } from '../lib/api'
import { BrandMark } from './Brand'
import { Button } from './ui'

export function LockScreen({
  appInfo,
  onUnlocked,
}: {
  appInfo: AppInfo | null
  onUnlocked: () => void
}) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 120)
    return () => window.clearTimeout(timer)
  }, [])

  const unlock = async () => {
    if (!password || checking) return
    setChecking(true)
    setError(null)
    try {
      const ok = await api.appLockVerify(password)
      if (!ok) {
        setError('That password is not correct. Try again.')
        inputRef.current?.focus()
        inputRef.current?.select()
        return
      }
      setPassword('')
      onUnlocked()
    } catch (unlockError) {
      setError(normalizeError(unlockError).message)
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="lock-screen">
      <div className="lock-screen__halo" />
      <div className="lock-screen__card">
        <div className="lock-screen__brand">
          <BrandMark size={50} glow />
          <span>
            <strong>
              <span>bw</span>SSH
            </strong>
            <small>by BitWise</small>
          </span>
        </div>
        <span className="lock-screen__icon">
          <LockKeyhole size={22} />
        </span>
        <h1>Workspace locked</h1>
        <p>Enter your software password to open bwSSH.</p>
        <div className="lock-screen__form">
          <div className="lock-screen__input">
            <KeyRound size={16} />
            <input
              ref={inputRef}
              type="password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void unlock()
              }}
              onKeyUp={(event) => setCapsLock(event.getModifierState?.('CapsLock') ?? false)}
              placeholder="Software password"
              autoComplete="current-password"
              spellCheck={false}
              aria-label="Software password"
            />
          </div>
          <Button
            variant="primary"
            onClick={() => void unlock()}
            loading={checking}
            disabled={!password}
          >
            {checking ? <Loader2 size={14} /> : <LockKeyhole size={14} />}
            Unlock
          </Button>
        </div>
        {capsLock && <span className="lock-screen__caps">Caps Lock is on</span>}
        {error && (
          <div className="lock-screen__error" role="alert">
            {error}
          </div>
        )}
        <div className="lock-screen__security">
          <ShieldCheck size={13} />
          <span>Argon2id-protected · stored only on this PC</span>
        </div>
      </div>
      <footer>
        <span>bwSSH {appInfo?.version ?? ''}</span>
        <span>·</span>
        <span>Local workspace</span>
      </footer>
    </div>
  )
}
