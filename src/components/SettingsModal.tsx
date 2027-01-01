import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import {
  Bot,
  Braces,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Laptop,
  LockKeyhole,
  Moon,
  Palette,
  PlugZap,
  RadioTower,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  TerminalSquare,
  Trash2,
} from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import type {
  AppInfo,
  AppLockStatus,
  KnownHost,
  McpStatus,
  TerminalPreferences,
  UiTheme,
} from '../types'
import { useSettings } from '../store/settingsStore'
import { FONT_OPTIONS, TERMINAL_THEMES, getTheme, toXtermTheme } from '../lib/themes'
import { api, isDesktop } from '../lib/api'
import { cn, formatDate } from '../lib/utils'
import { PROTOCOLS } from '../lib/protocols'
import { useToasts } from '../store/toastStore'
import { BrandMark } from './Brand'
import { Button, Field, IconButton, Modal, Select, Toggle } from './ui'
import { KeyGeneratorModal } from './KeyGeneratorModal'
import { SnippetsModal } from './SnippetsModal'

export type SettingsTab = 'appearance' | 'terminal' | 'security' | 'ai' | 'about'

interface SettingsModalProps {
  open: boolean
  onClose: () => void
  appInfo: AppInfo | null
  initialTab?: SettingsTab
  onLockStatusChange?: (status: AppLockStatus) => void
}

function TerminalPreview() {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const settings = useSettings()
  const theme = getTheme(settings.themeId)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const terminal = new Terminal({
      cursorBlink: settings.cursorBlink,
      cursorStyle: settings.cursorStyle,
      fontFamily: settings.fontFamily,
      fontSize: Math.max(10, settings.fontSize - 1),
      lineHeight: settings.lineHeight,
      theme: toXtermTheme(theme),
      allowTransparency: false,
      disableStdin: true,
      scrollback: 0,
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(container)
    terminalRef.current = terminal
    const timer = window.setTimeout(() => {
      fit.fit()
      terminal.write(
        [
          '\x1b[38;2;199;162;255m╭─\x1b[0m \x1b[38;2;143;233;198m~/bwSSH\x1b[0m \x1b[38;2;120;109;136mgit:(main)\x1b[0m\r\n',
          '\x1b[38;2;199;162;255m╰─\x1b[0m \x1b[38;2;108;181;255m$\x1b[0m ssh deploy@api.northstar.example\r\n',
          '\x1b[38;2;120;109;136mconnecting with ed25519…\x1b[0m\r\n',
          '\x1b[38;2;143;233;198m✓\x1b[0m \x1b[38;2;236;231;246mWelcome to Northstar API\x1b[0m\r\n\r\n',
          '\x1b[38;2;236;231;246mdeploy@api\x1b[0m:\x1b[38;2;108;181;255m~\x1b[0m$ ',
        ].join(''),
      )
    }, 60)
    const observer = new ResizeObserver(() => {
      try {
        fit.fit()
      } catch {
        // Container can briefly be zero-sized during modal transitions.
      }
    })
    observer.observe(container)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      terminal.dispose()
      terminalRef.current = null
    }
    // Theme and typography are updated live below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    terminal.options.theme = toXtermTheme(theme)
    terminal.options.fontFamily = settings.fontFamily
    terminal.options.fontSize = Math.max(10, settings.fontSize - 1)
    terminal.options.lineHeight = settings.lineHeight
    terminal.options.cursorStyle = settings.cursorStyle
    terminal.options.cursorBlink = settings.cursorBlink
  }, [settings, theme])

  return (
    <div className="terminal-preview">
      <div className="terminal-preview__chrome">
        <span className="window-dots">
          <i />
          <i />
          <i />
        </span>
        <span>deploy@api — bwSSH</span>
        <span className="terminal-preview__live">live preview</span>
      </div>
      <div ref={containerRef} className="terminal-preview__screen" />
    </div>
  )
}

function ThemeSwatch({ themeId }: { themeId: string }) {
  const theme = getTheme(themeId)
  return (
    <span className="theme-swatch" style={{ background: theme.background }}>
      {['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'].map((key) => (
        <i
          key={key}
          style={{ background: theme.palette[key as keyof typeof theme.palette] }}
        />
      ))}
    </span>
  )
}

export function SettingsModal({
  open,
  onClose,
  appInfo,
  initialTab,
  onLockStatusChange,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'appearance')
  const settings = useSettings()
  const addToast = useToasts((state) => state.add)
  const [knownHosts, setKnownHosts] = useState<KnownHost[]>([])
  const [hostsLoading, setHostsLoading] = useState(false)
  const [forgetting, setForgetting] = useState<string | null>(null)
  const [keyGeneratorOpen, setKeyGeneratorOpen] = useState(false)
  const [snippetsOpen, setSnippetsOpen] = useState(false)
  const [mcp, setMcp] = useState<McpStatus | null>(null)
  const [mcpBusy, setMcpBusy] = useState(false)
  const [mcpPort, setMcpPort] = useState('8765')
  const [mcpAllowControl, setMcpAllowControl] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [mcpLoading, setMcpLoading] = useState(false)
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [lockLoading, setLockLoading] = useState(false)
  const [lockBusy, setLockBusy] = useState(false)
  const [lockCurrent, setLockCurrent] = useState('')
  const [lockNew, setLockNew] = useState('')
  const [lockConfirm, setLockConfirm] = useState('')
  const [lockError, setLockError] = useState<string | null>(null)
  const [showLockPassword, setShowLockPassword] = useState(false)

  useEffect(() => {
    if (open) setTab(initialTab ?? 'appearance')
    else {
      setKeyGeneratorOpen(false)
      setSnippetsOpen(false)
    }
  }, [open, initialTab])

  const loadMcp = async () => {
    setMcpLoading(true)
    try {
      const status = await api.mcpStatus()
      setMcp(status)
      if (status.running) {
        setMcpPort(String(status.port))
        setMcpAllowControl(status.allowControl)
      }
    } catch (error) {
      addToast({
        kind: 'error',
        title: 'Could not read AI access status',
        message: error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : 'Unknown error',
      })
    } finally {
      setMcpLoading(false)
    }
  }

  const startStopMcp = async (start: boolean) => {
    setMcpBusy(true)
    try {
      if (start) {
        const port = Number.parseInt(mcpPort, 10)
        if (!Number.isFinite(port) || port < 1024 || port > 65535) {
          throw { code: 'MCP_PORT', message: 'Choose a local port between 1024 and 65535.' }
        }
        const status = await api.mcpStart(port, mcpAllowControl)
        setMcp(status)
        setShowToken(false)
        addToast({
          kind: 'success',
          title: 'AI access is live',
          message: `Listening on 127.0.0.1:${status.port}`,
        })
      } else {
        const status = await api.mcpStop()
        setMcp(status)
        addToast({ kind: 'info', title: 'AI access stopped' })
      }
    } catch (error) {
      addToast({
        kind: 'error',
        title: start ? 'Could not start AI access' : 'Could not stop AI access',
        message:
          error && typeof error === 'object' && 'message' in error
            ? String((error as { message: unknown }).message)
            : 'Unknown error',
      })
    } finally {
      setMcpBusy(false)
    }
  }

  const loadHosts = async () => {
    setHostsLoading(true)
    try {
      setKnownHosts(await api.listKnownHosts())
    } catch {
      setKnownHosts([])
    } finally {
      setHostsLoading(false)
    }
  }

  const loadLock = async () => {
    setLockLoading(true)
    try {
      const status = await api.appLockStatus()
      setLockStatus(status)
      onLockStatusChange?.(status)
    } catch {
      setLockStatus(null)
    } finally {
      setLockLoading(false)
    }
  }

  const validateNewLockPassword = () => {
    if (lockNew.length < 12) {
      return 'Use at least 12 characters for the app password.'
    }
    const classes = [
      /[a-z]/.test(lockNew),
      /[A-Z]/.test(lockNew),
      /[0-9]/.test(lockNew),
      /[^A-Za-z0-9\s]/.test(lockNew),
    ].filter(Boolean).length
    if (classes < 3) {
      return 'Use at least three of: lowercase, uppercase, numbers and symbols.'
    }
    if (lockNew !== lockConfirm) {
      return 'The new passwords do not match.'
    }
    return null
  }

  const saveAppLock = async () => {
    const validation = validateNewLockPassword()
    if (validation) {
      setLockError(validation)
      return
    }
    if (lockStatus?.enabled && !lockCurrent) {
      setLockError('Enter your current app password first.')
      return
    }
    setLockBusy(true)
    setLockError(null)
    try {
      const status = await api.appLockSet(
        lockNew,
        lockStatus?.enabled ? lockCurrent : undefined,
      )
      setLockStatus(status)
      onLockStatusChange?.(status)
      setLockCurrent('')
      setLockNew('')
      setLockConfirm('')
      addToast({
        kind: 'success',
        title: lockStatus?.enabled ? 'App password changed' : 'App password set',
        message: 'bwSSH will ask for it the next time it starts.',
      })
    } catch (error) {
      setLockError(
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Could not update the app password.',
      )
    } finally {
      setLockBusy(false)
    }
  }

  const removeAppLock = async () => {
    if (!lockCurrent) {
      setLockError('Enter your current app password first.')
      return
    }
    setLockBusy(true)
    setLockError(null)
    try {
      const status = await api.appLockRemove(lockCurrent)
      setLockStatus(status)
      onLockStatusChange?.(status)
      setLockCurrent('')
      setLockNew('')
      setLockConfirm('')
      addToast({
        kind: 'success',
        title: 'App password removed',
        message: 'bwSSH will open without a password next time.',
      })
    } catch (error) {
      setLockError(
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'Could not remove the app password.',
      )
    } finally {
      setLockBusy(false)
    }
  }

  useEffect(() => {
    if (open && tab === 'security') {
      void loadHosts()
      void loadLock()
    }
    if (open && tab === 'ai') void loadMcp()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab])

  const update = (patch: Partial<TerminalPreferences>) => settings.update(patch)

  const themeCards = TERMINAL_THEMES.map((theme) => (
    <button
      key={theme.id}
      className={cn('theme-card', settings.themeId === theme.id && 'is-selected')}
      onClick={() => update({ themeId: theme.id })}
    >
      <ThemeSwatch themeId={theme.id} />
      <span className="theme-card__copy">
        <strong>{theme.name}</strong>
        <small>{theme.description}</small>
      </span>
      {settings.themeId === theme.id && (
        <span className="theme-card__check">
          <Check size={11} strokeWidth={3} />
        </span>
      )}
    </button>
  ))

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="settings-modal"
      title="Settings"
      description="Tune the workspace without getting in the way of the work."
      footer={
        <>
          <span className="modal__footer-note">
            <ShieldCheck size={13} />
            Preferences are stored on this device
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="settings-layout">
        <nav className="settings-nav">
          <button
            className={cn(tab === 'appearance' && 'is-active')}
            onClick={() => setTab('appearance')}
          >
            <Palette size={16} />
            Appearance
          </button>
          <button
            className={cn(tab === 'terminal' && 'is-active')}
            onClick={() => setTab('terminal')}
          >
            <TerminalSquare size={16} />
            Terminal
          </button>
          <button
            className={cn(tab === 'security' && 'is-active')}
            onClick={() => setTab('security')}
          >
            <ShieldCheck size={16} />
            Security
          </button>
          <button
            className={cn(tab === 'ai' && 'is-active')}
            onClick={() => setTab('ai')}
          >
            <Bot size={16} />
            AI access
          </button>
          <button
            className={cn(tab === 'about' && 'is-active')}
            onClick={() => setTab('about')}
          >
            <Sparkles size={16} />
            About
          </button>

          <div className="settings-nav__spacer" />
          <div className="settings-nav__brand">
            <BrandMark size={30} />
            <span>
              <strong>bwSSH</strong>
              <small>v{appInfo?.version ?? '0.4.14'}</small>
            </span>
          </div>
        </nav>

        <div className="settings-content">
          {tab === 'appearance' && (
            <div className="settings-section">
              <header className="settings-section__head">
                <h3>Appearance</h3>
                <p>Keep the chrome quiet so your sessions can take the stage.</p>
              </header>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Interface text size</strong>
                  <span>Make menus, labels and settings easier to read. The terminal keeps its own font size.</span>
                </div>
                <div className="font-scale-control">
                  <span className="font-scale-sample" aria-hidden="true">Aa</span>
                  <div className="font-scale-slider">
                    <input
                      className="range"
                      type="range"
                      min={0.9}
                      max={1.4}
                      step={0.05}
                      value={settings.uiFontScale ?? 1.15}
                      onChange={(event) =>
                        update({ uiFontScale: Number.parseFloat(event.target.value) })
                      }
                      aria-label="Interface text size"
                    />
                    <div className="font-scale-ends">
                      <span>Compact</span>
                      <strong>{Math.round((settings.uiFontScale ?? 1.15) * 100)}%</strong>
                      <span>Large</span>
                    </div>
                  </div>
                </div>
                <div className="font-scale-presets">
                  {[0.9, 1, 1.1, 1.15, 1.25, 1.35].map((scale) => (
                    <button
                      key={scale}
                      className={cn(
                        'font-scale-preset',
                        Math.abs((settings.uiFontScale ?? 1.15) - scale) < 0.001 &&
                          'is-active',
                      )}
                      onClick={() => update({ uiFontScale: scale })}
                    >
                      {Math.round(scale * 100)}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Interface theme</strong>
                  <span>Follows live, even while connected.</span>
                </div>
                <div className="theme-mode-grid">
                  {[
                    { id: 'light' as UiTheme, label: 'Light', icon: Sun },
                    { id: 'dark' as UiTheme, label: 'Dark', icon: Moon },
                    { id: 'system' as UiTheme, label: 'System', icon: Laptop },
                  ].map((option) => (
                    <button
                      key={option.id}
                      className={cn('theme-mode', settings.uiTheme === option.id && 'is-selected')}
                      onClick={() => settings.setUiTheme(option.id)}
                    >
                      <span className={cn('theme-mode__preview', `is-${option.id}`)}>
                        <span className="theme-mode__preview-side" />
                        <span className="theme-mode__preview-body">
                          <i />
                          <i />
                          <i />
                        </span>
                      </span>
                      <span className="theme-mode__label">
                        <option.icon size={14} />
                        {option.label}
                        {settings.uiTheme === option.id && <Check size={13} />}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Workspace behaviour</strong>
                  <span>Choose what bwSSH remembers when it starts again.</span>
                </div>
                <Toggle
                  checked={settings.restoreTabs}
                  onChange={(restoreTabs) => update({ restoreTabs })}
                  label="Reopen sessions on launch"
                  description="Off by default. When enabled, restore SSH, SFTP and local shell tabs. External desktop windows are never reopened automatically."
                />
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>A little personality</strong>
                  <span>Session accents use the brand palette, chosen per connection.</span>
                </div>
                <div className="appearance-note">
                  <span className="appearance-note__icon">
                    <Palette size={17} />
                  </span>
                  <p>
                    Each connection can have its own accent and folder. Pick the colour while
                    creating or editing a session.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Keyboard first</strong>
                  <span>Everything important is one shortcut away.</span>
                </div>
                <div className="shortcut-list">
                  <div><span>Command palette</span><kbd>Ctrl Shift P</kbd></div>
                  <div><span>New connection</span><kbd>Ctrl Shift N</kbd></div>
                  <div><span>Close active tab</span><kbd>Ctrl Shift W</kbd></div>
                  <div><span>Search in terminal</span><kbd>Ctrl F</kbd></div>
                  <div><span>Copy / paste in terminal</span><kbd>Ctrl Shift C / V</kbd></div>
                  <div><span>Paste into terminal</span><kbd>Right click</kbd></div>
                </div>
              </div>
            </div>
          )}

          {tab === 'terminal' && (
            <div className="settings-section">
              <header className="settings-section__head">
                <div>
                  <h3>Terminal</h3>
                  <p>Your type, your colours, your cursor. Changes apply live.</p>
                </div>
                <Button variant="ghost" size="sm" onClick={settings.resetTerminal}>
                  <RefreshCw size={13} /> Reset
                </Button>
              </header>

              <TerminalPreview />

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Colour theme</strong>
                  <span>The preview updates as you choose.</span>
                </div>
                <div className="theme-grid">{themeCards}</div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Typography</strong>
                  <span>Monospace is doing the heavy lifting here.</span>
                </div>
                <div className="form-grid form-grid--two">
                  <div className="field">
                    <div className="field__top">
                      <label className="field__label">Font</label>
                    </div>
                    <Select
                      value={settings.fontFamily}
                      onChange={(fontFamily) => update({ fontFamily })}
                    >
                      {FONT_OPTIONS.map((font) => (
                        <option value={font.value} key={font.value}>
                          {font.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="field">
                    <div className="field__top">
                      <label className="field__label">Size</label>
                      <span className="field__hint">{settings.fontSize.toFixed(1)} px</span>
                    </div>
                    <input
                      className="range"
                      type="range"
                      min={11}
                      max={20}
                      step={0.5}
                      value={settings.fontSize}
                      onChange={(event) =>
                        update({ fontSize: Number.parseFloat(event.target.value) })
                      }
                    />
                  </div>
                </div>
                <div className="form-grid form-grid--two">
                  <div className="field">
                    <div className="field__top">
                      <label className="field__label">Line height</label>
                      <span className="field__hint">{settings.lineHeight.toFixed(2)}</span>
                    </div>
                    <input
                      className="range"
                      type="range"
                      min={1}
                      max={1.7}
                      step={0.05}
                      value={settings.lineHeight}
                      onChange={(event) =>
                        update({ lineHeight: Number.parseFloat(event.target.value) })
                      }
                    />
                  </div>
                  <div className="field">
                    <div className="field__top">
                      <label className="field__label">Scrollback</label>
                    </div>
                    <Select
                      value={settings.scrollback}
                      onChange={(value) => update({ scrollback: Number.parseInt(value, 10) })}
                    >
                      <option value={2000}>2,000 lines</option>
                      <option value={8000}>8,000 lines</option>
                      <option value={20000}>20,000 lines</option>
                      <option value={50000}>50,000 lines</option>
                    </Select>
                  </div>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Cursor & feedback</strong>
                  <span>Small details, felt every keystroke.</span>
                </div>
                <div className="segmented">
                  {(['block', 'bar', 'underline'] as const).map((style) => (
                    <button
                      key={style}
                      className={cn(settings.cursorStyle === style && 'is-active')}
                      onClick={() => settings.setCursor(style)}
                    >
                      {style === 'block' ? 'Block' : style === 'bar' ? 'Beam' : 'Underline'}
                    </button>
                  ))}
                </div>
                <Toggle
                  checked={settings.cursorBlink}
                  onChange={(cursorBlink) => update({ cursorBlink })}
                  label="Blinking cursor"
                  description="A gentle pulse while the terminal waits for input."
                />
                <Toggle
                  checked={settings.copyOnSelect}
                  onChange={(copyOnSelect) => update({ copyOnSelect })}
                  label="Copy selection automatically"
                  description="Selecting terminal text copies it. Right-click anywhere in the terminal to paste."
                />
                <Toggle
                  checked={settings.followTerminalCwd}
                  onChange={(followTerminalCwd) => update({ followTerminalCwd })}
                  label="Follow the terminal folder in SFTP"
                  description="When bash or zsh changes directory, the file browser follows it. Off by default because it injects a small prompt hook into the current shell."
                />
                <Toggle
                  checked={settings.broadcastInput}
                  onChange={(broadcastInput) => update({ broadcastInput })}
                  label="Broadcast typing to every terminal"
                  description="Every keystroke goes to all connected terminal tabs. Use the radio button in the top bar to switch this quickly."
                />
                <Toggle
                  checked={settings.bell}
                  onChange={(bell) => update({ bell })}
                  label="Audible bell"
                  description="Play a subtle sound when the remote system rings the bell."
                />
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Snippets</strong>
                  <span>Save and run the commands you type again and again.</span>
                </div>
                <div className="security-keygen-card">
                  <span className="security-keygen-card__icon">
                    <Braces size={18} />
                  </span>
                  <div>
                    <strong>Command snippets</strong>
                    <p>
                      Keep a reusable command library with names and optional automatic Enter.
                      Run snippets from any terminal session menu.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setSnippetsOpen(true)}
                  >
                    <Braces size={14} /> Manage
                  </Button>
                </div>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="settings-section">
              <header className="settings-section__head">
                <h3>Security</h3>
                <p>Local-first by design. You stay in control of every key.</p>
              </header>

              <div className="security-hero">
                <span className="security-hero__icon">
                  <ShieldCheck size={25} />
                </span>
                <div>
                  <strong>Credentials are kept in {appInfo?.credentialStore ?? 'your OS vault'}</strong>
                  <p>
                    Connection passwords and passphrases are never written to the profile
                    database. The optional software password stores only a one-way Argon2id
                    verifier on this PC.
                  </p>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Software password</strong>
                  <span>Ask for a password before showing your workspace at launch.</span>
                </div>
                <div className="app-lock-panel">
                  <span className="app-lock-panel__icon">
                    <LockKeyhole size={19} />
                  </span>
                  <div>
                    <strong>
                      {lockStatus?.enabled ? 'App password is on' : 'App password is off'}
                    </strong>
                    <p>
                      Argon2id-protected and stored only on this PC. The password itself is
                      never saved.
                    </p>
                  </div>
                  <span
                    className={cn(
                      'mcp-state',
                      lockStatus?.enabled ? 'is-live' : 'is-off',
                    )}
                  >
                    <span />
                    {lockStatus?.enabled ? 'On' : 'Off'}
                  </span>
                </div>

                {lockLoading ? (
                  <div className="settings-loading">Checking app password…</div>
                ) : (
                  <>
                    {lockStatus?.enabled && (
                      <Field label="Current password" htmlFor="app-lock-current">
                        <div className="password-input">
                          <KeyRound size={15} />
                          <input
                            id="app-lock-current"
                            className="input"
                            type={showLockPassword ? 'text' : 'password'}
                            value={lockCurrent}
                            onChange={(event) => {
                              setLockCurrent(event.target.value)
                              setLockError(null)
                            }}
                            autoComplete="current-password"
                            placeholder="Current app password"
                          />
                        </div>
                      </Field>
                    )}
                    <div className="form-grid form-grid--two">
                      <Field
                        label={lockStatus?.enabled ? 'New password' : 'Password'}
                        htmlFor="app-lock-new"
                      >
                        <div className="password-input">
                          <KeyRound size={15} />
                          <input
                            id="app-lock-new"
                            className="input"
                            type={showLockPassword ? 'text' : 'password'}
                            value={lockNew}
                            onChange={(event) => {
                              setLockNew(event.target.value)
                              setLockError(null)
                            }}
                            autoComplete="new-password"
                            placeholder="At least 12 characters"
                          />
                        </div>
                      </Field>
                      <Field label="Confirm password" htmlFor="app-lock-confirm">
                        <div className="password-input">
                          <KeyRound size={15} />
                          <input
                            id="app-lock-confirm"
                            className="input"
                            type={showLockPassword ? 'text' : 'password'}
                            value={lockConfirm}
                            onChange={(event) => {
                              setLockConfirm(event.target.value)
                              setLockError(null)
                            }}
                            autoComplete="new-password"
                            placeholder="Repeat it"
                          />
                        </div>
                      </Field>
                    </div>
                    <div className="app-lock-hint">
                      Use 12+ characters with at least three of: lowercase, uppercase,
                      numbers and symbols. There is no password recovery.
                    </div>
                    {lockError && (
                      <div className="app-lock-error" role="alert">
                        {lockError}
                      </div>
                    )}
                    <div className="app-lock-actions">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void saveAppLock()}
                        loading={lockBusy}
                        disabled={
                          lockBusy ||
                          !lockNew ||
                          !lockConfirm ||
                          (lockStatus?.enabled && !lockCurrent)
                        }
                      >
                        <LockKeyhole size={14} />
                        {lockStatus?.enabled ? 'Update password' : 'Set password'}
                      </Button>
                      {lockStatus?.enabled && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void removeAppLock()}
                          loading={lockBusy}
                          disabled={lockBusy || !lockCurrent}
                        >
                          Remove password
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowLockPassword((value) => !value)}
                      >
                        {showLockPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                        {showLockPassword ? 'Hide' : 'Show'}
                      </Button>
                    </div>
                  </>
                )}
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Trusted hosts</strong>
                  <span>Server fingerprints are pinned on first connection.</span>
                </div>
                {hostsLoading ? (
                  <div className="settings-loading">Checking known hosts…</div>
                ) : knownHosts.length === 0 ? (
                  <div className="security-empty">
                    <KeyRound size={20} />
                    <span>
                      No pinned hosts yet. On your first SSH login you'll be asked to verify the
                      server's fingerprint.
                    </span>
                  </div>
                ) : (
                  <div className="known-hosts">
                    {knownHosts.map((host) => (
                      <div className="known-host" key={`${host.host}:${host.port}`}>
                        <span className="known-host__icon">
                          <ShieldCheck size={16} />
                        </span>
                        <div className="known-host__copy">
                          <strong>
                            {host.host}:{host.port}
                            <span>{host.keyType}</span>
                          </strong>
                          <code>{host.fingerprint}</code>
                          <small>Trusted {formatDate(new Date(host.trustedAt).getTime() / 1000)}</small>
                        </div>
                        <button
                          className="known-host__remove"
                          disabled={forgetting === `${host.host}:${host.port}`}
                          onClick={async () => {
                            setForgetting(`${host.host}:${host.port}`)
                            try {
                              await api.forgetKnownHost(host.host, host.port)
                              setKnownHosts((current) =>
                                current.filter(
                                  (item) =>
                                    !(item.host === host.host && item.port === host.port),
                                ),
                              )
                              addToast({
                                kind: 'success',
                                title: 'Host fingerprint forgotten',
                                message: `${host.host}:${host.port} will be verified again next time.`,
                              })
                            } catch {
                              addToast({
                                kind: 'error',
                                title: 'Could not forget host',
                                message: 'Please try again.',
                              })
                            } finally {
                              setForgetting(null)
                            }
                          }}
                        >
                          <Trash2 size={14} />
                          Forget
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>SSH key tools</strong>
                  <span>Create modern OpenSSH keys without leaving bwSSH.</span>
                </div>
                <div className="security-keygen-card">
                  <span className="security-keygen-card__icon">
                    <KeyRound size={18} />
                  </span>
                  <div>
                    <strong>Generate a key pair</strong>
                    <p>
                      Ed25519, RSA or ECDSA. Save the public key to your server and keep the
                      private key encrypted on this PC.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setKeyGeneratorOpen(true)}
                  >
                    <Sparkles size={14} /> Generate
                  </Button>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Private on disk</strong>
                  <span>Your data directory is documented, portable, and yours.</span>
                </div>
                <div className="path-row">
                  <code>{appInfo?.dataDir ?? '—'}</code>
                  <Button variant="secondary" size="sm" onClick={() => void api.openDataDir()}>
                    <FolderOpen size={14} /> Open folder
                  </Button>
                </div>
              </div>

              <KeyGeneratorModal
                open={open && keyGeneratorOpen}
                onClose={() => setKeyGeneratorOpen(false)}
              />
            </div>
          )}

          <SnippetsModal
            open={open && snippetsOpen}
            onClose={() => setSnippetsOpen(false)}
          />

          {tab === 'ai' && (
            <div className="settings-section">
              <header className="settings-section__head">
                <h3>AI access</h3>
                <p>Connect any MCP-capable AI client to your open bwSSH sessions.</p>
              </header>

              <div className="mcp-hero">
                <span className="mcp-hero__icon">
                  <Bot size={25} />
                </span>
                <div>
                  <strong>Model Context Protocol bridge</strong>
                  <p>
                    bwSSH speaks MCP over a local HTTP endpoint. Any MCP client — Claude,
                    Cursor, local agents or your own — can read terminal output, remote stats,
                    SFTP listings and files. Control tools stay off unless you explicitly enable
                    them.
                  </p>
                </div>
                <span className={cn('mcp-state', mcp?.running ? 'is-live' : 'is-off')}>
                  <span />
                  {mcp?.running ? 'Live' : 'Off'}
                </span>
              </div>

              {mcpLoading ? (
                <div className="settings-loading">Checking AI access…</div>
              ) : (
                <>
                  <div className="settings-group">
                    <div className="settings-group__label">
                      <strong>Local bridge</strong>
                      <span>
                        Bound to 127.0.0.1 only. The access token is stored in Windows Credential
                        Manager.
                      </span>
                    </div>
                    <Toggle
                      checked={Boolean(mcp?.running)}
                      disabled={mcpBusy}
                      onChange={(start) => void startStopMcp(start)}
                      label={mcp?.running ? 'AI access is running' : 'Start AI access'}
                      description={
                        mcp?.running
                          ? 'Stop the bridge to change its port or permission level.'
                          : 'No traffic leaves this computer until an AI client connects to it.'
                      }
                    />
                    <div className="mcp-settings-row">
                      <div className="field">
                        <div className="field__top">
                          <label className="field__label">Local port</label>
                        </div>
                        <input
                          className="input"
                          type="number"
                          min={1024}
                          max={65535}
                          value={mcpPort}
                          disabled={Boolean(mcp?.running) || mcpBusy}
                          onChange={(event) => setMcpPort(event.target.value)}
                        />
                      </div>
                      <div className="mcp-endpoint">
                        <span>Endpoint</span>
                        <code>
                          http://127.0.0.1:{mcp?.running ? mcp.port : mcpPort || '8765'}/mcp
                        </code>
                      </div>
                    </div>
                    <Toggle
                      checked={mcp?.running ? mcp.allowControl : mcpAllowControl}
                      disabled={Boolean(mcp?.running) || mcpBusy}
                      onChange={setMcpAllowControl}
                      label="Allow AI to control terminals and write files"
                      description="Adds send_terminal and write_remote_file. Without this, AI access is read-only. Only enable for a client you trust."
                    />
                    {mcp?.allowControl && (
                      <div className="inline-notice is-warning">
                        <ShieldAlert size={15} />
                        <span>
                          Control is enabled. This AI client can type into terminals and modify
                          remote files while the bridge is running.
                        </span>
                      </div>
                    )}
                  </div>

                  {mcp?.running && mcp.token && (
                    <>
                      <div className="settings-group">
                        <div className="settings-group__label">
                          <strong>Access token</strong>
                          <span>Paste this into the client, or copy the complete config below.</span>
                        </div>
                        <div className="path-row mcp-token-row">
                          <code>{showToken ? mcp.token : '•'.repeat(36)}</code>
                          <IconButton
                            label={showToken ? 'Hide token' : 'Show token'}
                            onClick={() => setShowToken((visible) => !visible)}
                          >
                            {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                          </IconButton>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              void api.clipboardWriteText(mcp.token ?? '').then(() =>
                                addToast({ kind: 'success', title: 'Access token copied' }),
                              )
                            }}
                          >
                            <Copy size={13} /> Copy
                          </Button>
                        </div>
                      </div>

                      <div className="settings-group">
                        <div className="settings-group__label">
                          <strong>Client config</strong>
                          <span>
                            For AI clients that launch MCP servers over stdio. Requires Node.js
                            and <code>npx</code>.
                          </span>
                        </div>
                        <div className="mcp-config">
                          <pre>{mcp.clientConfig}</pre>
                          <button
                            onClick={() => {
                              void api
                                .clipboardWriteText(mcp.clientConfig ?? '')
                                .then(() =>
                                  addToast({ kind: 'success', title: 'MCP client config copied' }),
                                )
                            }}
                          >
                            <Copy size={13} /> Copy config
                          </button>
                        </div>
                        <div className="mcp-howto">
                          <PlugZap size={14} />
                          <span>
                            Add this block under <code>mcpServers</code> in your AI client's
                            configuration, restart the client, and ask it to call{' '}
                            <code>bwssh_list_sessions</code>. Open the terminal session in bwSSH
                            first.
                          </span>
                        </div>
                      </div>

                      <div className="settings-group">
                        <div className="settings-group__label">
                          <strong>Available tools</strong>
                          <span>
                            {mcp.tools.filter((tool) => tool.control).length > 0
                              ? 'Read and control tools are enabled.'
                              : 'Read-only tools are enabled.'}
                          </span>
                        </div>
                        <div className="mcp-tools">
                          {mcp.tools.map((tool) => (
                            <div className="mcp-tool" key={tool.name}>
                              <span className="mcp-tool__icon">
                                {tool.control ? (
                                  <RadioTower size={14} />
                                ) : (
                                  <Bot size={14} />
                                )}
                              </span>
                              <div>
                                <code>{tool.name}</code>
                                <span>{tool.description}</span>
                              </div>
                              <span className={cn('mcp-tool__badge', tool.control && 'is-control')}>
                                {tool.control ? 'Control' : 'Read'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  {!mcp?.running && (
                    <div className="mcp-stopped-note">
                      <RadioTower size={16} />
                      <span>
                        Start the bridge to generate an endpoint and access token. Nothing is
                        exposed while it is off.
                      </span>
                    </div>
                  )}

                  <div className="mcp-security-note">
                    <ShieldCheck size={15} />
                    <p>
                      Keep this token private. The bridge is local-only, but any local process or
                      MCP client holding the token can read the sessions you have opened. Use
                      read-only mode unless the AI genuinely needs control.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'about' && (
            <div className="settings-section">
              <header className="settings-section__head">
                <h3>About bwSSH</h3>
                <p>A quiet, capable workspace by BitWise Technology Solutions.</p>
              </header>

              <div className="about-hero">
                <div className="about-hero__mark">
                  <BrandMark size={98} />
                </div>
                <div>
                  <div className="about-hero__wordmark">
                    <span>bw</span>SSH
                  </div>
                  <p>
                    BitWise SSH. Every connection, one calm workspace — built with a Rust core
                    for speed, safety, and long sessions that just work.
                  </p>
                  <div className="about-hero__meta">
                    <span>Version {appInfo?.version ?? '0.4.14'}</span>
                    <span>·</span>
                    <span>{appInfo?.os ?? 'desktop'}</span>
                    <span>·</span>
                    <span>Tauri + Rust</span>
                  </div>
                </div>
              </div>

              <div className="about-stats">
                <div>
                  <strong>{PROTOCOLS.filter((protocol) => protocol.tier === 'native').length}</strong>
                  <span>native protocols</span>
                </div>
                <div>
                  <strong>{PROTOCOLS.filter((protocol) => protocol.tier === 'system').length}</strong>
                  <span>system bridges</span>
                </div>
                <div>
                  <strong>100%</strong>
                  <span>local credentials</span>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-group__label">
                  <strong>Support at a glance</strong>
                  <span>Honest labels, no surprises.</span>
                </div>
                <div className="support-matrix">
                  {PROTOCOLS.map((protocol) => (
                    <div className="support-row" key={protocol.id}>
                      <span>{protocol.label}</span>
                      <span className={cn('support-pill', `is-${protocol.tier}`)}>
                        {protocol.tier === 'native'
                          ? 'Native'
                          : protocol.tier === 'system'
                            ? 'System app'
                            : 'Coming next'}
                      </span>
                      <small>{protocol.tagline}</small>
                    </div>
                  ))}
                </div>
              </div>

              <div className="about-credits">
                <div>
                  <span>Made by</span>
                  <strong>BitWise Technology Solutions</strong>
                </div>
                <div>
                  <span>Built on</span>
                  <strong>Rust · Tauri · React · xterm.js</strong>
                </div>
                <div>
                  <span>Secure transport</span>
                  <strong>russh · OS credential vault</strong>
                </div>
              </div>

              <a
                className="about-link"
                href="https://bitwise.edu.my"
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  event.preventDefault()
                  if (isDesktop) {
                    void openUrl('https://bitwise.edu.my')
                  } else {
                    window.open('https://bitwise.edu.my', '_blank', 'noopener,noreferrer')
                  }
                }}
              >
                bitwise.edu.my
                <ExternalLink size={13} />
              </a>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
