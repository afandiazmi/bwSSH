import { useEffect, useMemo, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  Check,
  Eye,
  EyeOff,
  FileKey2,
  FolderOpen,
  KeyRound,
  Laptop,
  LockKeyhole,
  MonitorUp,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Unplug,
} from 'lucide-react'
import type {
  Profile,
  ProfileInput,
  ProfileOptions,
  ProtocolId,
  SerialPortInfo,
  WslDistro,
} from '../types'
import {
  PROTOCOL_GROUPS,
  PROTOCOLS,
  getProtocol,
  tierLabel,
} from '../lib/protocols'
import { api, isDesktop } from '../lib/api'
import { cn, defaultOptions } from '../lib/utils'
import { useAppStore } from '../store/appStore'
import { Button, Field, Modal, Select, Toggle } from './ui'
import { ProtocolTile } from './ProtocolTile'
import { KeyGeneratorModal } from './KeyGeneratorModal'

interface ConnectionModalProps {
  open: boolean
  profile?: Profile | null
  initialProtocol?: ProtocolId
  folders: string[]
  onClose: () => void
  onSubmit: (input: ProfileInput, connect: boolean) => Promise<void>
}

interface FormState {
  name: string
  protocol: ProtocolId
  host: string
  port: string
  username: string
  folder: string
  color: string
  authMethod: string
  keyPath: string
  description: string
  favorite: boolean
  options: ProfileOptions
  password: string
  passphrase: string
  savePassword: boolean
  savePassphrase: boolean
}

const COLORS = [
  { id: 'iris', label: 'Iris' },
  { id: 'violet', label: 'Violet' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'mint', label: 'Mint' },
  { id: 'amber', label: 'Amber' },
  { id: 'orange', label: 'Orange' },
  { id: 'rose', label: 'Rose' },
  { id: 'sky', label: 'Sky' },
  { id: 'slate', label: 'Slate' },
]

function initialForm(profile?: Profile | null, protocol: ProtocolId = 'ssh'): FormState {
  const meta = getProtocol(protocol)
  return {
    name: profile?.name ?? '',
    protocol: profile?.protocol ?? protocol,
    host: profile?.host ?? '',
    port: String(profile?.port ?? meta.defaultPort ?? ''),
    username: profile?.username ?? '',
    folder: profile?.folder ?? 'Sessions',
    color: profile?.color ?? meta.tone,
    authMethod: profile?.authMethod ?? (meta.needsAuth ? 'password' : 'none'),
    keyPath: profile?.keyPath ?? '',
    description: profile?.description ?? '',
    favorite: profile?.favorite ?? false,
    options: { ...defaultOptions(), ...(profile?.options ?? {}) },
    password: '',
    passphrase: '',
    savePassword: profile?.hasPassword ?? true,
    savePassphrase: profile?.hasPassphrase ?? true,
  }
}

export function ConnectionModal({
  open,
  profile,
  initialProtocol = 'ssh',
  folders,
  onClose,
  onSubmit,
}: ConnectionModalProps) {
  const [form, setForm] = useState<FormState>(() => initialForm(profile, initialProtocol))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState<'save' | 'connect' | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [keyGeneratorOpen, setKeyGeneratorOpen] = useState(false)
  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([])
  const [wslDistros, setWslDistros] = useState<WslDistro[]>([])
  const profiles = useAppStore((state) => state.profiles)
  const jumpHosts = useMemo(
    () =>
      profiles.filter(
        (item) => item.protocol === 'ssh' && item.id !== profile?.id && item.host,
      ),
    [profiles, profile?.id],
  )
  const meta = getProtocol(form.protocol)
  const isEditing = Boolean(profile?.id)

  useEffect(() => {
    if (!open) return
    setForm(initialForm(profile, initialProtocol))
    setErrors({})
    setSubmitError(null)
    setSaving(null)
    setShowPassword(false)
    setShowPassphrase(false)
    setKeyGeneratorOpen(false)
  }, [open, profile, initialProtocol])

  useEffect(() => {
    if (!open || form.protocol !== 'serial' || serialPorts.length > 0) return
    void api.listSerialPorts().then((ports) => {
      setSerialPorts(ports)
      setForm((current) => {
        if (current.options.serialPort || !ports[0]) return current
        return {
          ...current,
          options: { ...current.options, serialPort: ports[0].name },
        }
      })
    })
  }, [open, form.protocol, serialPorts.length])

  useEffect(() => {
    if (!open || form.protocol !== 'wsl' || wslDistros.length > 0) return
    void api.listWslDistros().then((distros) => {
      setWslDistros(distros)
      setForm((current) => {
        if (current.options.wslDistro || !distros[0]) return current
        return {
          ...current,
          options: { ...current.options, wslDistro: distros[0].name },
        }
      })
    })
  }, [open, form.protocol, wslDistros.length])

  const supportedGroups = useMemo(
    () =>
      PROTOCOL_GROUPS.map((group) => ({
        group,
        items: PROTOCOLS.filter(
          (protocolItem) => protocolItem.group === group && protocolItem.tier !== 'soon',
        ),
      })).filter((entry) => entry.items.length > 0),
    [],
  )
  const soonProtocols = PROTOCOLS.filter((protocolItem) => protocolItem.tier === 'soon')

  const selectProtocol = (protocol: ProtocolId) => {
    setForm((current) => {
      const previousDefault = getProtocol(current.protocol).defaultPort
      const nextMeta = getProtocol(protocol)
      const portIsDefault =
        !current.port || current.port === String(previousDefault ?? '')
      return {
        ...current,
        protocol,
        authMethod: nextMeta.needsAuth
          ? current.authMethod === 'none'
            ? 'password'
            : current.authMethod
          : 'none',
        port: portIsDefault ? String(nextMeta.defaultPort ?? '') : current.port,
        color: current.color || nextMeta.tone,
      }
    })
    setErrors({})
  }

  const patch = (value: Partial<FormState>) => setForm((current) => ({ ...current, ...value }))
  const patchOptions = (value: Partial<ProfileOptions>) =>
    setForm((current) => ({
      ...current,
      options: { ...current.options, ...value },
    }))

  const chooseKey = async () => {
    if (!isDesktop) return
    const selected = await openDialog({
      multiple: false,
      directory: false,
      title: 'Choose a private key',
      filters: [
        { name: 'Private keys', extensions: ['pem', 'key', 'ppk', 'pub'] },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (typeof selected === 'string') patch({ keyPath: selected })
  }

  const chooseFolder = async (key: 'localPath' | 'workingDir') => {
    if (!isDesktop) return
    const selected = await openDialog({
      directory: true,
      multiple: false,
      title: key === 'localPath' ? 'Choose a folder' : 'Choose a working directory',
    })
    if (typeof selected === 'string') {
      if (key === 'localPath') patchOptions({ localPath: selected })
      else patchOptions({ workingDir: selected })
    }
  }

  const validate = () => {
    const next: Record<string, string> = {}
    if (!form.name.trim()) next.name = 'Give this connection a name.'
    if (meta.needsHost && !form.host.trim()) next.host = 'A hostname or IP address is required.'
    if ((form.protocol === 'ssh' || form.protocol === 'sftp') && !form.username.trim()) {
      next.username = 'A username is required.'
    }
    if (form.protocol === 'ssh' || form.protocol === 'sftp') {
      if (form.authMethod === 'key' && !form.keyPath.trim()) {
        next.keyPath = 'Choose a private key file.'
      }
      if (
        !isEditing &&
        form.authMethod === 'password' &&
        !form.password &&
        !form.savePassword
      ) {
        next.password = 'Enter a password, or ask to be prompted when connecting.'
      }
    }
    if (form.protocol === 'serial' && !form.options.serialPort) {
      next.serialPort = 'Choose a serial port.'
    }
    if (form.protocol === 'browser' && !form.options.browserUrl?.trim() && !form.host.trim()) {
      next.browserUrl = 'Enter a web address.'
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  const buildInput = (): ProfileInput => {
    const portValue = Number.parseInt(form.port, 10)
    return {
      id: profile?.id ?? null,
      name: form.name.trim(),
      protocol: form.protocol,
      host: form.host.trim() || null,
      port: Number.isFinite(portValue) ? portValue : null,
      username: form.username.trim() || null,
      folder: form.folder.trim() || 'Sessions',
      color: form.color,
      authMethod: form.authMethod,
      keyPath: form.keyPath.trim() || null,
      description: form.description.trim() || null,
      favorite: form.favorite,
      options: form.options,
      password: form.password || null,
      passphrase: form.passphrase || null,
      savePassword: form.savePassword,
      savePassphrase: form.savePassphrase,
    }
  }

  const submit = async (connect: boolean) => {
    setSubmitError(null)
    if (!validate()) return
    setSaving(connect ? 'connect' : 'save')
    try {
      await onSubmit(buildInput(), connect)
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Could not save this connection.'
      setSubmitError(message)
    } finally {
      setSaving(null)
    }
  }

  const protocolNotice = (() => {
    if (meta.tier === 'system') {
      if (form.protocol === 'rdp') {
        return 'Opens with Microsoft Remote Desktop. Windows will ask for the session password.'
      }
      if (form.protocol === 'vnc') {
        return 'Opens with the VNC viewer installed on this PC. Password handling stays with that app.'
      }
      if (form.protocol === 'browser') {
        return 'Opens in your default browser, keeping bwSSH light and focused.'
      }
      return 'Opens in Windows File Explorer.'
    }
    if (form.protocol === 'telnet' || form.protocol === 'serial') {
      return 'This is a native connection, but the protocol itself does not encrypt traffic. Use a trusted network.'
    }
    return null
  })()

  const secureNative = form.protocol === 'ssh' || form.protocol === 'sftp'
  const localNative = form.protocol === 'local' || form.protocol === 'wsl'
  const unencryptedNative = form.protocol === 'telnet' || form.protocol === 'serial'
  const headlineCopy = secureNative
    ? 'Native, fast, and encrypted end to end.'
    : localNative
      ? 'Native, direct, and running on this computer.'
      : unencryptedNative
        ? 'Native access. The protocol itself is unencrypted.'
        : 'Bridged to a trusted app on your computer.'

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="connection-modal"
      title={isEditing ? 'Edit connection' : 'New connection'}
      description={
        isEditing
          ? 'Update how this place is reached. Changes take effect on the next connection.'
          : 'Choose a protocol, add the essentials, and you are ready to go.'
      }
      footer={
        <>
          <span className={cn('modal__footer-note', unencryptedNative && 'is-warning')}>
            {meta.tier === 'system' ? (
              <MonitorUp size={13} />
            ) : secureNative ? (
              <ShieldCheck size={13} />
            ) : unencryptedNative ? (
              <ShieldAlert size={13} />
            ) : (
              <Laptop size={13} />
            )}
            {meta.tier === 'system'
              ? 'Connection opens in a trusted system app'
              : secureNative
                ? 'Host keys are verified before login'
                : unencryptedNative
                  ? 'Unencrypted protocol — trusted networks only'
                  : 'Runs locally on this device'}
          </span>
          <div className="modal__footer-actions">
            <Button variant="ghost" onClick={onClose} disabled={Boolean(saving)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={() => void submit(false)}
              loading={saving === 'save'}
              disabled={Boolean(saving)}
            >
              <Save size={15} />
              Save
            </Button>
            <Button
              variant="primary"
              onClick={() => void submit(true)}
              loading={saving === 'connect'}
              disabled={Boolean(saving)}
            >
              <MonitorUp size={15} />
              Save & connect
            </Button>
          </div>
        </>
      }
    >
      <div className="connection-layout">
        <nav className="protocol-nav" aria-label="Connection type">
          <div className="protocol-nav__scroll">
            {supportedGroups.map(({ group, items }) => (
              <div className="protocol-nav__group" key={group}>
                <span className="protocol-nav__label">{group}</span>
                {items.map((protocolItem) => (
                  <button
                    key={protocolItem.id}
                    className={cn(
                      'protocol-nav__item',
                      form.protocol === protocolItem.id && 'is-active',
                    )}
                    onClick={() => selectProtocol(protocolItem.id)}
                    type="button"
                  >
                    <ProtocolTile protocol={protocolItem.id} size="xs" />
                    <span>
                      <strong>{protocolItem.label}</strong>
                      <small>
                        {protocolItem.tier === 'system' ? 'System app' : protocolItem.tagline}
                      </small>
                    </span>
                    {form.protocol === protocolItem.id && <Check size={13} />}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="protocol-nav__soon">
            <span>Coming next</span>
            <div>
              {soonProtocols.slice(0, 4).map((protocolItem) => (
                <span key={protocolItem.id} title={`${protocolItem.label} — ${tierLabel(protocolItem.tier)}`}>
                  {protocolItem.label}
                </span>
              ))}
            </div>
          </div>
        </nav>

        <div className="connection-form">
          <div className="connection-form__headline">
            <div className="connection-form__headline-icon">
              <ProtocolTile protocol={form.protocol} size="md" />
            </div>
            <div>
              <h3>{meta.label} connection</h3>
              <p>{headlineCopy}</p>
            </div>
            <span className={cn('tier-chip', `tier-chip--${meta.tier}`)}>
              {tierLabel(meta.tier)}
            </span>
          </div>

          {protocolNotice && (
            <div className="inline-notice">
              <Sparkles size={15} />
              <span>{protocolNotice}</span>
            </div>
          )}

          <div className="form-section">
            <div className="form-section__title">
              <span>01</span>
              <h4>Name it</h4>
            </div>
            <div className="form-grid form-grid--two">
              <Field label="Connection name" error={errors.name} htmlFor="connection-name">
                <input
                  id="connection-name"
                  className={cn('input', errors.name && 'is-error')}
                  value={form.name}
                  onChange={(event) => patch({ name: event.target.value })}
                  placeholder="e.g. Production API"
                  autoComplete="off"
                />
              </Field>
              <Field label="Folder" htmlFor="connection-folder">
                <div className="input-with-icon">
                  <FolderOpen size={15} />
                  <input
                    id="connection-folder"
                    className="input"
                    value={form.folder}
                    onChange={(event) => patch({ folder: event.target.value })}
                    placeholder="Sessions"
                    list="folder-suggestions"
                  />
                  <datalist id="folder-suggestions">
                    {folders.map((folder) => (
                      <option value={folder} key={folder} />
                    ))}
                  </datalist>
                </div>
              </Field>
            </div>
            <Field
              label="Description"
              hint="Optional"
              htmlFor="connection-description"
            >
              <input
                id="connection-description"
                className="input"
                value={form.description}
                onChange={(event) => patch({ description: event.target.value })}
                placeholder="What lives here, and why does it matter?"
              />
            </Field>
          </div>

          {(meta.needsHost || form.protocol === 'browser' || form.protocol === 'file') && (
            <div className="form-section">
              <div className="form-section__title">
                <span>02</span>
                <h4>
                  {form.protocol === 'browser'
                    ? 'Address'
                    : form.protocol === 'file'
                      ? 'Folder'
                      : 'Destination'}
                </h4>
              </div>

              {form.protocol === 'browser' ? (
                <Field
                  label="Web address"
                  error={errors.browserUrl}
                  htmlFor="browser-url"
                >
                  <input
                    id="browser-url"
                    className={cn('input', errors.browserUrl && 'is-error')}
                    value={form.options.browserUrl ?? ''}
                    onChange={(event) => patchOptions({ browserUrl: event.target.value })}
                    placeholder="https://intranet.bitwise.local"
                    spellCheck={false}
                  />
                </Field>
              ) : form.protocol === 'file' ? (
                <Field label="Folder path" htmlFor="file-path">
                  <div className="input-with-action">
                    <input
                      id="file-path"
                      className="input"
                      value={form.options.localPath ?? ''}
                      onChange={(event) => patchOptions({ localPath: event.target.value })}
                      placeholder="C:\Users\you\Projects"
                    />
                    <button type="button" onClick={() => void chooseFolder('localPath')}>
                      <FolderOpen size={15} />
                      Browse
                    </button>
                  </div>
                </Field>
              ) : (
                <>
                  <div className="form-grid form-grid--host">
                    <Field label="Host or IP address" error={errors.host} htmlFor="connection-host">
                      <div className="input-with-icon">
                        <Server size={15} />
                        <input
                          id="connection-host"
                          className={cn('input', errors.host && 'is-error')}
                          value={form.host}
                          onChange={(event) => patch({ host: event.target.value })}
                          placeholder="server.example.com"
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </div>
                    </Field>
                    <Field label="Port" htmlFor="connection-port">
                      <input
                        id="connection-port"
                        className="input"
                        type="number"
                        min={1}
                        max={65535}
                        value={form.port}
                        onChange={(event) => patch({ port: event.target.value })}
                      />
                    </Field>
                  </div>
                  {meta.needsUsername && form.protocol !== 'rdp' && (
                    <div className="form-grid form-grid--two">
                      <Field label="Username" error={errors.username} htmlFor="connection-username">
                        <input
                          id="connection-username"
                          className={cn('input', errors.username && 'is-error')}
                          value={form.username}
                          onChange={(event) => patch({ username: event.target.value })}
                          placeholder="deploy"
                          spellCheck={false}
                          autoComplete="username"
                        />
                      </Field>
                    </div>
                  )}
                  {form.protocol === 'rdp' && (
                    <div className="form-grid form-grid--two">
                      <Field label="Username" hint="Windows sign-in" htmlFor="connection-username">
                        <input
                          id="connection-username"
                          className="input"
                          value={form.username}
                          onChange={(event) => patch({ username: event.target.value })}
                          placeholder="name or BITWISE\\name"
                          autoComplete="username"
                        />
                      </Field>
                      <Field label="Domain" hint="Optional" htmlFor="rdp-domain">
                        <input
                          id="rdp-domain"
                          className="input"
                          value={form.options.rdpDomain ?? ''}
                          onChange={(event) => patchOptions({ rdpDomain: event.target.value })}
                          placeholder="BITWISE"
                        />
                      </Field>
                    </div>
                  )}
                  {form.protocol === 'vnc' && (
                    <Field
                      label="Display number"
                      hint="Optional, adds to port 5900"
                      htmlFor="vnc-display"
                    >
                      <input
                        id="vnc-display"
                        className="input"
                        type="number"
                        min={0}
                        max={99}
                        value={form.options.vncDisplay ?? ''}
                        onChange={(event) =>
                          patchOptions({
                            vncDisplay: event.target.value
                              ? Number.parseInt(event.target.value, 10)
                              : null,
                          })
                        }
                        placeholder="0"
                      />
                    </Field>
                  )}
                  {(form.protocol === 'ssh' || form.protocol === 'sftp') && (
                    <Field
                      label="Jump host"
                      hint="Optional · open it once so its fingerprint is trusted"
                      htmlFor="connection-jump"
                    >
                      <Select
                        id="connection-jump"
                        value={form.options.proxyJump ?? ''}
                        onChange={(value) =>
                          patchOptions({ proxyJump: value || null })
                        }
                      >
                        <option value="">Direct connection</option>
                        {jumpHosts.map((host) => (
                          <option value={host.id} key={host.id}>
                            {host.name} · {host.username ? `${host.username}@` : ''}
                            {host.host}:{host.port ?? 22}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                </>
              )}
            </div>
          )}

          {(form.protocol === 'ssh' || form.protocol === 'sftp') && (
            <div className="form-section">
              <div className="form-section__title">
                <span>03</span>
                <h4>Authentication</h4>
              </div>
              <div className="auth-tabs">
                <button
                  type="button"
                  className={cn(form.authMethod === 'password' && 'is-active')}
                  onClick={() => patch({ authMethod: 'password' })}
                >
                  <LockKeyhole size={15} />
                  Password
                </button>
                <button
                  type="button"
                  className={cn(form.authMethod === 'key' && 'is-active')}
                  onClick={() => patch({ authMethod: 'key' })}
                >
                  <FileKey2 size={15} />
                  Private key
                </button>
              </div>

              {form.authMethod === 'password' ? (
                <>
                  <Field
                    label="Password"
                    error={errors.password}
                    hint={
                      isEditing && profile?.hasPassword
                        ? 'Saved password is kept unless you type a new one'
                        : undefined
                    }
                    htmlFor="connection-password"
                  >
                    <div className="input-with-action">
                      <div className="password-input">
                        <KeyRound size={15} />
                        <input
                          id="connection-password"
                          className={cn('input', errors.password && 'is-error')}
                          type={showPassword ? 'text' : 'password'}
                          value={form.password}
                          onChange={(event) => patch({ password: event.target.value })}
                          placeholder={
                            profile?.hasPassword ? '••••••••••••  saved' : 'Enter a password'
                          }
                          autoComplete="new-password"
                        />
                      </div>
                      <button
                        type="button"
                        className="input-icon-action"
                        onClick={() => setShowPassword((visible) => !visible)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </Field>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={form.savePassword}
                      onChange={(event) => patch({ savePassword: event.target.checked })}
                    />
                    <span className="check-row__box">
                      <Check size={11} strokeWidth={3} />
                    </span>
                    <span>
                      <strong>Save in Windows Credential Manager</strong>
                      <small>
                        Encrypted by Windows. Never stored in bwSSH's database or sent anywhere
                        else.
                      </small>
                    </span>
                  </label>
                </>
              ) : (
                <>
                  <Field
                    label="Private key"
                    hint="OpenSSH or PuTTY .ppk"
                    error={errors.keyPath}
                    htmlFor="connection-key"
                  >
                    <div className="input-with-action">
                      <input
                        id="connection-key"
                        className={cn('input', errors.keyPath && 'is-error')}
                        value={form.keyPath}
                        onChange={(event) => patch({ keyPath: event.target.value })}
                        placeholder="C:\Users\you\.ssh\id_ed25519"
                        spellCheck={false}
                      />
                      <button type="button" onClick={() => void chooseKey()}>
                        <FileKey2 size={15} />
                        Choose
                      </button>
                    </div>
                  </Field>
                  <Field
                    label="Key passphrase"
                    hint="Leave blank if your key has none"
                    htmlFor="connection-passphrase"
                  >
                    <div className="input-with-action">
                      <div className="password-input">
                        <KeyRound size={15} />
                        <input
                          id="connection-passphrase"
                          className="input"
                          type={showPassphrase ? 'text' : 'password'}
                          value={form.passphrase}
                          onChange={(event) => patch({ passphrase: event.target.value })}
                          placeholder={
                            profile?.hasPassphrase ? '••••••••••••  saved' : 'Optional passphrase'
                          }
                          autoComplete="new-password"
                        />
                      </div>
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
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={form.savePassphrase}
                      onChange={(event) => patch({ savePassphrase: event.target.checked })}
                    />
                    <span className="check-row__box">
                      <Check size={11} strokeWidth={3} />
                    </span>
                    <span>
                      <strong>Remember passphrase securely</strong>
                      <small>Stored in Windows Credential Manager, separate from your key.</small>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="keygen-link"
                    onClick={() => setKeyGeneratorOpen(true)}
                  >
                    <KeyRound size={13} />
                    Don't have a key? Generate one now
                  </button>
                </>
              )}
            </div>
          )}

          {form.protocol === 'serial' && (
            <div className="form-section">
              <div className="form-section__title">
                <span>02</span>
                <h4>Port settings</h4>
              </div>
              <div className="form-grid form-grid--two">
                <Field label="Serial port" error={errors.serialPort} htmlFor="serial-port">
                  <Select
                    id="serial-port"
                    value={form.options.serialPort ?? ''}
                    onChange={(value) => patchOptions({ serialPort: value })}
                  >
                    {serialPorts.length === 0 && <option value="">No ports detected</option>}
                    {serialPorts.map((port) => (
                      <option value={port.name} key={port.name}>
                        {port.name} · {port.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Baud rate" htmlFor="serial-baud">
                  <Select
                    id="serial-baud"
                    value={form.options.baudRate}
                    onChange={(value) =>
                      patchOptions({ baudRate: Number.parseInt(value, 10) })
                    }
                  >
                    {[9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map(
                      (rate) => (
                        <option value={rate} key={rate}>
                          {rate.toLocaleString()}
                        </option>
                      ),
                    )}
                  </Select>
                </Field>
              </div>
              <div className="form-grid form-grid--four">
                <Field label="Data bits" htmlFor="serial-bits">
                  <Select
                    id="serial-bits"
                    value={form.options.dataBits}
                    onChange={(value) =>
                      patchOptions({ dataBits: Number.parseInt(value, 10) })
                    }
                  >
                    {[5, 6, 7, 8].map((bits) => (
                      <option value={bits} key={bits}>
                        {bits}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Parity" htmlFor="serial-parity">
                  <Select
                    id="serial-parity"
                    value={form.options.parity}
                    onChange={(value) => patchOptions({ parity: value })}
                  >
                    <option value="none">None</option>
                    <option value="even">Even</option>
                    <option value="odd">Odd</option>
                  </Select>
                </Field>
                <Field label="Stop bits" htmlFor="serial-stop">
                  <Select
                    id="serial-stop"
                    value={form.options.stopBits}
                    onChange={(value) => patchOptions({ stopBits: value })}
                  >
                    <option value="1">1</option>
                    <option value="2">2</option>
                  </Select>
                </Field>
                <Field label="Flow control" htmlFor="serial-flow">
                  <Select
                    id="serial-flow"
                    value={form.options.flowControl}
                    onChange={(value) => patchOptions({ flowControl: value })}
                  >
                    <option value="none">None</option>
                    <option value="hardware">Hardware</option>
                    <option value="software">Software</option>
                  </Select>
                </Field>
              </div>
            </div>
          )}

          {(form.protocol === 'local' || form.protocol === 'wsl') && (
            <div className="form-section">
              <div className="form-section__title">
                <span>02</span>
                <h4>Shell</h4>
              </div>
              {form.protocol === 'local' ? (
                <Field
                  label="Shell executable"
                  hint="Leave blank for PowerShell"
                  htmlFor="local-shell"
                >
                  <input
                    id="local-shell"
                    className="input"
                    value={form.options.shell ?? ''}
                    onChange={(event) => patchOptions({ shell: event.target.value })}
                    placeholder="C:\Program Files\PowerShell\7\pwsh.exe"
                  />
                </Field>
              ) : (
                <Field label="Distribution" htmlFor="wsl-distro">
                  <Select
                    id="wsl-distro"
                    value={form.options.wslDistro ?? ''}
                    onChange={(value) => patchOptions({ wslDistro: value })}
                  >
                    {wslDistros.length === 0 && <option value="">Default distribution</option>}
                    {wslDistros.map((distro) => (
                      <option value={distro.name} key={distro.name}>
                        {distro.name}
                        {distro.isDefault ? ' · default' : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="form-grid form-grid--two">
                <Field label="Working directory" hint="Optional" htmlFor="working-dir">
                  <div className="input-with-action">
                    <input
                      id="working-dir"
                      className="input"
                      value={form.options.workingDir ?? ''}
                      onChange={(event) => patchOptions({ workingDir: event.target.value })}
                      placeholder="C:\Users\you\Projects"
                    />
                    <button type="button" onClick={() => void chooseFolder('workingDir')}>
                      <FolderOpen size={15} />
                      Browse
                    </button>
                  </div>
                </Field>
                <Field label="Startup command" hint="Optional" htmlFor="startup-command">
                  <input
                    id="startup-command"
                    className="input"
                    value={form.options.startupCommand ?? ''}
                    onChange={(event) => patchOptions({ startupCommand: event.target.value })}
                    placeholder="nvim ."
                  />
                </Field>
              </div>
            </div>
          )}

          {form.protocol === 'ssh' && (
            <details className="advanced">
              <summary>
                <Terminal size={14} />
                Shell options
              </summary>
              <Field
                label="Startup command"
                hint="Runs after login"
                htmlFor="ssh-startup"
              >
                <input
                  id="ssh-startup"
                  className="input"
                  value={form.options.startupCommand ?? ''}
                  onChange={(event) => patchOptions({ startupCommand: event.target.value })}
                  placeholder="cd /srv/app && clear"
                />
              </Field>
            </details>
          )}

          <div className="form-section form-section--appearance">
            <div className="form-section__title">
              <span>✦</span>
              <h4>Make it yours</h4>
            </div>
            <div className="color-row">
              <span className="color-row__label">Accent</span>
              <div className="color-dots">
                {COLORS.map((color) => (
                  <button
                    key={color.id}
                    type="button"
                    className={cn(
                      'color-dot',
                      `protocol-tile--${color.id}`,
                      form.color === color.id && 'is-selected',
                    )}
                    aria-label={color.label}
                    title={color.label}
                    onClick={() => patch({ color: color.id })}
                  >
                    {form.color === color.id && <Check size={10} strokeWidth={3} />}
                  </button>
                ))}
              </div>
            </div>
            <Toggle
              checked={form.favorite}
              onChange={(favorite) => patch({ favorite })}
              label="Pin to favourites"
              description="Keep it at the top of the sidebar and home workspace."
            />
          </div>

          {submitError && (
            <div className="form-error">
              <Unplug size={15} />
              <span>{submitError}</span>
            </div>
          )}
        </div>
      </div>
      <KeyGeneratorModal
        open={open && keyGeneratorOpen}
        onClose={() => setKeyGeneratorOpen(false)}
        defaultComment={
          form.username
            ? `${form.username}@${form.host || 'bwssh'}`
            : 'bwssh'
        }
        onUseKey={(privatePath, passphrase) => {
          patch({
            keyPath: privatePath,
            passphrase,
            authMethod: 'key',
            savePassphrase: Boolean(passphrase),
          })
          setKeyGeneratorOpen(false)
        }}
      />
    </Modal>
  )
}
