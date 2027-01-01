import { useEffect, useMemo, useRef, useState } from 'react'
import { Home, LockKeyhole, Moon, Plus, Search, Settings2, Sun } from 'lucide-react'
import type {
  AppLockStatus,
  ConnectOptions,
  Profile,
  ProfileInput,
  ProtocolId,
  SessionTab,
} from './types'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import { api, isDesktop, normalizeError } from './lib/api'
import { startSessionBus } from './lib/sessionBus'
import { useAppStore } from './store/appStore'
import { useSettings } from './store/settingsStore'
import { useTransferStore } from './store/transferStore'
import { useEditorStore } from './store/editorStore'
import { useToasts, toastError, toastInfo, toastSuccess } from './store/toastStore'
import { cn, formatBytes, profileToInput, defaultOptions, isEditableTarget } from './lib/utils'
import { PROTOCOL_BY_ID, getProtocol } from './lib/protocols'
import { BrandMark } from './components/Brand'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { Welcome, type QuickConnectValue } from './components/Welcome'
import { SessionView } from './components/SessionView'
import { ConnectionModal } from './components/ConnectionModal'
import { SettingsModal, type SettingsTab } from './components/SettingsModal'
import { HostKeyDialog } from './components/HostKeyDialog'
import { CredentialDialog, type CredentialRequest } from './components/CredentialDialog'
import { CommandPalette } from './components/CommandPalette'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ContextMenuHost, type ContextMenuFallback } from './components/ContextMenu'
import { Toaster } from './components/Toaster'
import { TransferQueue } from './components/TransferQueue'
import { SnippetsModal } from './components/SnippetsModal'
import { LockScreen } from './components/LockScreen'
import { Button } from './components/ui'

interface ConnectionEditorState {
  open: boolean
  profile: Profile | null
  protocol: ProtocolId
}

interface CredentialState extends CredentialRequest {
  tab?: SessionTab
  trustedFingerprint?: string
}

function BootScreen({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  return (
    <div className="boot-screen">
      <div className="boot-screen__halo" />
      <div className="boot-screen__logo">
        <BrandMark size={88} glow />
      </div>
      <div className="boot-screen__wordmark">
        <span>bw</span>SSH
      </div>
      <p>Every connection. One calm workspace.</p>
      {error ? (
        <>
          <div className="boot-screen__error">{error}</div>
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        </>
      ) : (
        <div className="boot-screen__loader">
          <span />
          <span />
          <span />
        </div>
      )}
      <span className="boot-screen__footer">Rust-powered · by BitWise</span>
    </div>
  )
}

function parseQuickEndpoint(
  raw: string,
  protocol: ProtocolId,
): { host?: string; username?: string; port?: number; url?: string } {
  let value = raw.trim()
  if (protocol === 'browser') {
    const url = /^https?:\/\//i.test(value) ? value : `https://${value}`
    return { url }
  }
  value = value.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')
  if (!value || /\s/.test(value)) {
    throw new Error('Use a hostname like deploy@server or server:22.')
  }
  let username: string | undefined
  const at = value.lastIndexOf('@')
  if (at >= 0) {
    username = value.slice(0, at)
    value = value.slice(at + 1)
  }
  const meta = getProtocol(protocol)
  let host = value
  let port = meta.defaultPort
  const bracket = value.match(/^\[([^\]]+)](?::(\d+))?$/)
  if (bracket) {
    host = bracket[1]
    if (bracket[2]) port = Number.parseInt(bracket[2], 10)
  } else {
    const colon = value.lastIndexOf(':')
    if (colon > 0 && value.indexOf(':') === colon) {
      const maybePort = Number.parseInt(value.slice(colon + 1), 10)
      if (Number.isFinite(maybePort)) {
        host = value.slice(0, colon)
        port = maybePort
      }
    }
  }
  if (!host || /[\\/]/.test(host)) {
    throw new Error('That address does not look right. Try user@host or host:port.')
  }
  return { host, username, port }
}

export default function App() {
  const profiles = useAppStore((state) => state.profiles)
  const tabs = useAppStore((state) => state.tabs)
  const activeTabId = useAppStore((state) => state.activeTabId)
  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) ?? null,
    [tabs, activeTabId],
  )
  const initialized = useAppStore((state) => state.initialized)
  const initError = useAppStore((state) => state.initError)
  const appInfo = useAppStore((state) => state.appInfo)
  const splitTabId = useAppStore((state) => state.splitTabId)
  const splitOrientation = useAppStore((state) => state.splitOrientation)
  const focusTab = useAppStore((state) => state.focusTab)
  const detachTab = useAppStore((state) => state.detachTab)
  const init = useAppStore((state) => state.init)
  const refreshProfiles = useAppStore((state) => state.refreshProfiles)
  const handleSessionState = useAppStore((state) => state.handleSessionState)
  const handleSessionStats = useAppStore((state) => state.handleSessionStats)
  const openProfile = useAppStore((state) => state.openProfile)
  const retryConnection = useAppStore((state) => state.retryConnection)
  const closeTab = useAppStore((state) => state.closeTab)
  const closeTabsForProfile = useAppStore((state) => state.closeTabsForProfile)
  const upsertLocalProfile = useAppStore((state) => state.upsertLocalProfile)
  const setActiveTab = useAppStore((state) => state.setActiveTab)
  const settings = useSettings()
  const addToast = useToasts((state) => state.add)

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    return window.localStorage.getItem('bwssh-sidebar-collapsed') === '1'
  })
  const [connectionEditor, setConnectionEditor] = useState<ConnectionEditorState>({
    open: false,
    profile: null,
    protocol: 'ssh',
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('appearance')
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [snippetsOpen, setSnippetsOpen] = useState(false)
  const [lockStatus, setLockStatus] = useState<AppLockStatus | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [credential, setCredential] = useState<CredentialState | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [hostTrustLoading, setHostTrustLoading] = useState(false)
  const [dismissedHostKeys, setDismissedHostKeys] = useState<Set<string>>(new Set())
  const [dismissedAuth, setDismissedAuth] = useState<Set<string>>(new Set())
  const sessionBusStarted = useRef(false)
  const restoreAttempted = useRef(false)
  const reconnectRef = useRef<(tab: SessionTab) => void>(() => undefined)
  const [restoreReady, setRestoreReady] = useState(false)

  useEffect(() => {
    void init()
    let active = true
    void api
      .appLockStatus()
      .then((status) => {
        if (active) setLockStatus(status)
      })
      .catch(() => {
        if (active) setLockStatus({ enabled: false, updatedAt: null })
      })
    if (!sessionBusStarted.current) {
      sessionBusStarted.current = true
      void startSessionBus({
        onState: (event) => handleSessionState(event),
        onStats: (event) => handleSessionStats(event),
        onTransfer: (event) => {
          useTransferStore.getState().applyEvent(event)
          const toastId = event.jobId
            ? `transfer-job-${event.jobId}`
            : `transfer-${event.transferId}`
          const direction = event.direction
          const progress =
            event.total > 0
              ? Math.min(100, Math.round((event.transferred / event.total) * 100))
              : undefined
          if (event.status === 'running') {
            addToast({
              id: toastId,
              kind: 'transfer',
              direction,
              title: `${direction === 'upload' ? 'Uploading' : 'Downloading'} ${event.fileName}${
                progress !== undefined ? ` · ${progress}%` : ''
              }`,
              message:
                event.total > 0
                  ? `${formatBytes(event.transferred)} of ${formatBytes(event.total)}`
                  : 'Working…',
              progress,
              indefinite: true,
              action:
                direction === 'upload' && event.jobId
                  ? {
                      label: 'Cancel upload',
                      onClick: () =>
                        useTransferStore.getState().cancelJob(event.jobId as string),
                    }
                  : undefined,
            })
          } else if (event.status === 'done') {
            addToast({
              id: toastId,
              kind: 'transfer',
              direction,
              title: `${event.fileName} ${direction === 'upload' ? 'uploaded' : 'downloaded'}`,
              message: event.total > 0 ? `100% · ${formatBytes(event.total)}` : 'Complete',
              progress: 100,
              indefinite: false,
              action: undefined,
            })
          } else {
            addToast({
              id: toastId,
              kind: 'error',
              title: `${event.fileName} did not transfer`,
              message: event.message ?? 'The transfer stopped unexpectedly.',
              action: undefined,
              indefinite: false,
              progress: undefined,
            })
          }
        },
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const resolved =
        settings.uiTheme === 'system' ? (media.matches ? 'dark' : 'light') : settings.uiTheme
      root.dataset.theme = resolved
      root.style.colorScheme = resolved
      if (isDesktop) {
        void getCurrentWindow().setTheme(resolved).catch(() => undefined)
      }
    }
    apply()
    if (settings.uiTheme === 'system') {
      media.addEventListener('change', apply)
      return () => media.removeEventListener('change', apply)
    }
  }, [settings.uiTheme])

  useEffect(() => {
    const scale = Number.isFinite(settings.uiFontScale)
      ? Math.min(1.4, Math.max(0.9, settings.uiFontScale))
      : 1.15
    document.documentElement.style.setProperty('--ui-font-scale', String(scale))
  }, [settings.uiFontScale])

  useEffect(() => {
    if (!initialized || !isDesktop) return
    void WebviewWindow.getByLabel('editor')
      .then((window) => {
        if (!window) useEditorStore.getState().reset()
      })
      .catch(() => undefined)
  }, [initialized])

  useEffect(() => {
    if (
      !initialized ||
      !lockStatus ||
      (lockStatus.enabled && !unlocked) ||
      restoreAttempted.current
    ) {
      return
    }
    restoreAttempted.current = true
    const key = 'bwssh-open-tabs'
    if (!settings.restoreTabs) {
      window.localStorage.removeItem(key)
      setRestoreReady(true)
      return
    }
    let saved: { profiles?: string[]; activeIndex?: number } | null = null
    try {
      saved = JSON.parse(window.localStorage.getItem(key) ?? 'null')
    } catch {
      saved = null
    }
    const wanted = saved?.profiles ?? []
    const restoreProfiles = wanted
      .map((id) => profiles.find((profile) => profile.id === id))
      .filter(
        (profile): profile is Profile =>
          Boolean(profile) &&
          ['ssh', 'sftp', 'local', 'wsl', 'telnet', 'serial'].includes(profile!.protocol),
      )
    if (restoreProfiles.length === 0) {
      setRestoreReady(true)
      return
    }
    void (async () => {
      const sessionIds: string[] = []
      for (const profile of restoreProfiles) {
        sessionIds.push(await openProfile(profile))
      }
      const index = Math.min(
        Math.max(saved?.activeIndex ?? restoreProfiles.length - 1, 0),
        sessionIds.length - 1,
      )
      if (sessionIds[index]) setActiveTab(sessionIds[index])
      setRestoreReady(true)
    })()
    // The restore should run once, after the first profile load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, profiles.length, settings.restoreTabs, lockStatus, unlocked])

  useEffect(() => {
    if (!restoreReady) return
    if (!settings.restoreTabs) {
      window.localStorage.removeItem('bwssh-open-tabs')
      return
    }
    const entries = tabs
      .filter((tab) =>
        ['ssh', 'sftp', 'local', 'wsl', 'telnet', 'serial'].includes(tab.protocol),
      )
      .map((tab) => tab.profile.id)
    if (entries.length === 0) {
      window.localStorage.removeItem('bwssh-open-tabs')
      return
    }
    const activeIndex = tabs.findIndex((tab) => tab.id === activeTabId)
    window.localStorage.setItem(
      'bwssh-open-tabs',
      JSON.stringify({
        profiles: entries,
        activeIndex: Math.max(0, activeIndex),
      }),
    )
  }, [tabs, activeTabId, restoreReady, settings.restoreTabs])

  useEffect(() => {
    window.localStorage.setItem('bwssh-sidebar-collapsed', sidebarCollapsed ? '1' : '0')
  }, [sidebarCollapsed])

  useEffect(() => {
    if (credential?.tab && !tabs.some((tab) => tab.id === credential.tab?.id)) {
      setCredential(null)
    }
  }, [tabs, credential?.tab])

  useEffect(() => {
    if (!activeTab || activeTab.status !== 'error' || activeTab.errorCode !== 'AUTH_REQUIRED') {
      return
    }
    if (credential) return
    const key = `${activeTab.id}:AUTH_REQUIRED`
    if (dismissedAuth.has(key)) return
    setCredential({
      profile: activeTab.profile,
      tab: activeTab,
      kind: activeTab.profile.authMethod === 'key' ? 'passphrase' : 'password',
      reason:
        activeTab.profile.authMethod === 'key'
          ? 'This private key needs its passphrase before the session can continue.'
          : 'The server needs a password for this connection.',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id, activeTab?.status, activeTab?.errorCode, credential, dismissedAuth])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey
      if (!modifier) return
      if (event.shiftKey && event.code === 'KeyP') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
        return
      }
      if (event.shiftKey && event.code === 'KeyN') {
        event.preventDefault()
        openNewConnection()
        return
      }
      if (event.shiftKey && event.code === 'KeyW' && activeTab) {
        event.preventDefault()
        void closeTab(activeTab.id)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id, closeTab])

  const openNewConnection = (protocol: ProtocolId = 'ssh') => {
    setPaletteOpen(false)
    setConnectionEditor({ open: true, profile: null, protocol })
  }

  const openSettings = (tab: SettingsTab = 'appearance') => {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  const askForCredentials = (
    profile: Profile,
    tab?: SessionTab,
    reason?: string,
  ) => {
    setCredential({
      profile,
      tab,
      kind: profile.authMethod === 'key' ? 'passphrase' : 'password',
      reason,
    })
  }

  const connectProfile = async (profile: Profile, tab?: SessionTab) => {
    const needsPassword =
      (profile.protocol === 'ssh' || profile.protocol === 'sftp') &&
      profile.authMethod === 'password' &&
      !profile.hasPassword
    const failedAuth = tab?.errorCode === 'AUTH_REQUIRED' || tab?.errorCode === 'AUTH_FAILED'
    if (failedAuth) {
      askForCredentials(
        profile,
        tab,
        tab.errorCode === 'AUTH_FAILED'
          ? 'The saved credentials were rejected. Enter a new password to continue.'
          : undefined,
      )
      return
    }
    if (needsPassword) {
      askForCredentials(profile, tab)
      return
    }
    if (tab) {
      await retryConnection(tab, {})
    } else {
      await openProfile(profile)
    }
  }

  const handleReconnect = async (tab: SessionTab) => {
    setDismissedAuth((current) => {
      const next = new Set(current)
      next.delete(`${tab.id}:AUTH_REQUIRED`)
      return next
    })
    setDismissedHostKeys((current) => {
      const next = new Set(current)
      if (tab.hostKey) next.delete(`${tab.id}:${tab.hostKey.fingerprint}`)
      return next
    })
    await connectProfile(tab.profile, tab)
  }
  reconnectRef.current = (tab) => void handleReconnect(tab)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const inTerminal = Boolean(target?.closest('.xterm'))
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (!inTerminal && isEditableTarget(event.target))
      ) {
        return
      }
      if (event.key.toLowerCase() !== 'r') return
      const state = useAppStore.getState()
      const tab = state.tabs.find((item) => item.id === state.activeTabId)
      if (!tab || (tab.status !== 'disconnected' && tab.status !== 'closed')) return
      event.preventDefault()
      reconnectRef.current(tab)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const handleQuickConnect = async ({ protocol, raw }: QuickConnectValue) => {
    if (!['ssh', 'sftp', 'telnet', 'rdp', 'vnc', 'browser'].includes(protocol)) {
      openNewConnection(protocol)
      return
    }
    try {
      const parsed = parseQuickEndpoint(raw, protocol)
      let username = parsed.username ?? null
      if ((protocol === 'ssh' || protocol === 'sftp') && !username) {
        const home = await api.getHomeDir().catch(() => '')
        username = home.split(/[\\/]/).filter(Boolean).pop() ?? null
      }
      const existing = profiles.find(
        (profile) =>
          profile.protocol === protocol &&
          profile.host === parsed.host &&
          (profile.username ?? null) === username &&
          (profile.port ?? PROTOCOL_BY_ID[protocol].defaultPort) === parsed.port,
      )
      if (existing) {
        await connectProfile(existing)
        return
      }
      const meta = getProtocol(protocol)
      const now = new Date().toISOString()
      const profileInput: ProfileInput = {
        name:
          protocol === 'browser'
            ? parsed.url?.replace(/^https?:\/\//, '').split('/')[0] ?? 'Web workspace'
            : parsed.host ?? 'Quick connection',
        protocol,
        host: parsed.host ?? null,
        port: parsed.port ?? null,
        username,
        folder: 'Quick connect',
        color: meta.tone,
        authMethod: protocol === 'ssh' || protocol === 'sftp' ? 'password' : 'none',
        favorite: false,
        description: 'Created from Quick connect.',
        options: {
          ...defaultOptions(),
          browserUrl: parsed.url ?? null,
        },
        savePassword: false,
        savePassphrase: false,
      }
      const saved = await api.saveProfile(profileInput)
      upsertLocalProfile(saved)
      await refreshProfiles()
      toastInfo('Saved to Quick connect', saved.name)
      await connectProfile(saved)
    } catch (error) {
      toastError('Quick connect needs a little more', normalizeError(error).message)
    }
  }

  const handleDetach = (tab: SessionTab) => {
    if (!isDesktop) return
    try {
      const window = new WebviewWindow('detached', {
        url: `index.html?detached=${encodeURIComponent(tab.id)}&profile=${encodeURIComponent(tab.profile.id)}`,
        title: `${tab.title} — bwSSH`,
        width: 1100,
        height: 720,
        minWidth: 760,
        minHeight: 480,
        resizable: true,
        center: true,
      })
      void window.once('tauri://created', () => detachTab(tab.id))
      void window.once('tauri://error', (event) => {
        toastError('Could not detach this tab', String(event.payload ?? 'The window was blocked.'))
      })
    } catch (error) {
      toastError('Could not detach this tab', normalizeError(error).message)
    }
  }

  const handleSaveConnection = async (input: ProfileInput, connect: boolean) => {
    const saved = await api.saveProfile(input)
    upsertLocalProfile(saved)
    await refreshProfiles()
    setConnectionEditor({ open: false, profile: null, protocol: 'ssh' })
    toastSuccess(
      connectionEditor.profile ? 'Connection updated' : 'Connection saved',
      saved.name,
    )
    if (connect) {
      await connectProfile(saved)
    }
  }

  const handleDeleteProfile = async () => {
    if (!deleteTarget) return
    setDeleteLoading(true)
    try {
      await closeTabsForProfile(deleteTarget.id)
      await api.deleteProfile(deleteTarget.id)
      await refreshProfiles()
      toastSuccess('Connection deleted', deleteTarget.name)
      setDeleteTarget(null)
    } catch (error) {
      toastError('Could not delete connection', normalizeError(error).message)
    } finally {
      setDeleteLoading(false)
    }
  }

  const handleImportSshConfig = async () => {
    setPaletteOpen(false)
    const id = toastInfo('Reading ~/.ssh/config…', 'Hosts, keys and jump hosts only.')
    try {
      const summary = await api.importSshConfig()
      await refreshProfiles()
      useToasts.getState().dismiss(id)
      if (summary.imported > 0) {
        toastSuccess(
          `${summary.imported} SSH host${summary.imported === 1 ? '' : 's'} imported`,
          'Review the jump hosts and add passwords or key passphrases when you connect.',
        )
      } else {
        toastInfo(
          'Nothing new to import',
          'Your OpenSSH hosts are already in bwSSH.',
        )
      }
    } catch (error) {
      useToasts.getState().dismiss(id)
      toastError('SSH config import did not complete', normalizeError(error).message)
    }
  }

  const handleCredentialSubmit = async (value: string, remember: boolean) => {
    const request = credential
    if (!request) return
    let profile = request.profile
    if (remember) {
      const saved = await api.saveProfile(
        profileToInput(profile, {
          password: request.kind === 'password' ? value : undefined,
          passphrase: request.kind === 'passphrase' ? value : undefined,
          savePassword:
            request.kind === 'password' ? true : profile.hasPassword,
          savePassphrase:
            request.kind === 'passphrase' ? true : profile.hasPassphrase,
        }),
      )
      profile = saved
      upsertLocalProfile(saved)
      void refreshProfiles()
    }
    const options: ConnectOptions = {
      password: request.kind === 'password' ? value : undefined,
      passphrase: request.kind === 'passphrase' ? value : undefined,
      trustedFingerprint: request.trustedFingerprint,
    }
    setCredential(null)
    if (request.tab) {
      await retryConnection(request.tab, options)
    } else {
      await openProfile(profile, options)
    }
  }

  const handleTrustHost = async () => {
    const tab = activeTab
    const hostKey = tab?.hostKey
    if (!tab || !hostKey) return
    const key = `${tab.id}:${hostKey.fingerprint}`
    setDismissedHostKeys((current) => new Set(current).add(key))
    setHostTrustLoading(true)
    try {
      if (
        (tab.profile.protocol === 'ssh' || tab.profile.protocol === 'sftp') &&
        tab.profile.authMethod === 'password' &&
        !tab.profile.hasPassword
      ) {
        setHostTrustLoading(false)
        setCredential({
          profile: tab.profile,
          tab,
          kind: 'password',
          trustedFingerprint: hostKey.fingerprint,
          reason: 'Server identity verified. Enter the password to finish connecting.',
        })
        return
      }
      await retryConnection(tab, { trustedFingerprint: hostKey.fingerprint })
    } catch (error) {
      toastError('Could not continue', normalizeError(error).message)
    } finally {
      setHostTrustLoading(false)
    }
  }

  const hostKeyPrompt = (() => {
    if (!activeTab || activeTab.status !== 'error' || !activeTab.hostKey) return null
    const key = `${activeTab.id}:${activeTab.hostKey.fingerprint}`
    if (dismissedHostKeys.has(key)) return null
    return activeTab.hostKey
  })()

  const folderNames = useMemo(
    () => [...new Set(profiles.map((profile) => profile.folder).filter(Boolean))].sort(),
    [profiles],
  )

  const buildShellContextMenu: ContextMenuFallback = (target) => {
    if (target.closest('.modal-backdrop')) return null
    const resolvedTheme =
      settings.uiTheme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : settings.uiTheme
    return {
      header: {
        title: 'Workspace',
        subtitle: appInfo?.version ? `bwSSH ${appInfo.version}` : 'bwSSH',
      },
      items: [
        {
          id: 'new-connection',
          label: 'New connection',
          icon: <Plus size={14} />,
          hint: 'Ctrl+Shift+N',
          onSelect: () => openNewConnection(),
        },
        {
          id: 'command-palette',
          label: 'Command palette',
          icon: <Search size={14} />,
          hint: 'Ctrl+Shift+P',
          onSelect: () => setPaletteOpen(true),
        },
        {
          id: 'home',
          label: 'Workspace home',
          icon: <Home size={14} />,
          disabled: !activeTab,
          onSelect: () => setActiveTab(null),
        },
        { id: 'shell-separator-1', separator: true },
        {
          id: 'theme',
          label: resolvedTheme === 'dark' ? 'Use light theme' : 'Use dark theme',
          icon: resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />,
          onSelect: () =>
            useSettings.getState().setUiTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
        },
        {
          id: 'settings',
          label: 'Settings',
          icon: <Settings2 size={14} />,
          onSelect: () => openSettings('appearance'),
        },
        ...(lockStatus?.enabled
          ? [
              { id: 'shell-separator-2', separator: true as const },
              {
                id: 'lock-now',
                label: 'Lock now',
                icon: <LockKeyhole size={14} />,
                onSelect: () => setUnlocked(false),
              },
            ]
          : []),
      ],
    }
  }

  if (!initialized || !lockStatus) {
    return (
      <>
        <BootScreen error={initError} onRetry={() => void init()} />
        <Toaster />
        <ContextMenuHost />
      </>
    )
  }

  if (lockStatus.enabled && !unlocked) {
    return (
      <>
        <LockScreen appInfo={appInfo} onUnlocked={() => setUnlocked(true)} />
        <Toaster />
        <ContextMenuHost />
      </>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
        onNew={() => openNewConnection()}
        onOpenProfile={(profile) => void connectProfile(profile)}
        onEditProfile={(profile) =>
          setConnectionEditor({ open: true, profile, protocol: profile.protocol })
        }
        onDeleteProfile={setDeleteTarget}
        onSettings={() => openSettings('appearance')}
        onAiAccess={() => openSettings('ai')}
        onHome={() => setActiveTab(null)}
      />

      <div className="workspace-shell">
        <TopBar
          onNew={() => openNewConnection()}
          onPalette={() => setPaletteOpen(true)}
          onSettings={() => openSettings('appearance')}
          onReconnect={(tab) => void handleReconnect(tab)}
          onDetach={handleDetach}
          compactTabs={sidebarCollapsed}
        />
        <main className="workspace">
          <div className={activeTab ? 'home-view is-hidden' : 'home-view'}>
            <Welcome
              profiles={profiles}
              appInfo={appInfo}
              tabCount={tabs.length}
              onQuickConnect={(value) => void handleQuickConnect(value)}
              onNew={openNewConnection}
              onOpenProfile={(profile) => void connectProfile(profile)}
              onImportSshConfig={() => void handleImportSshConfig()}
              onPalette={() => setPaletteOpen(true)}
            />
          </div>
          <div
            className={cn(
              'tab-stack',
              splitTabId && tabs.some((tab) => tab.id === splitTabId) && 'has-split',
              splitTabId && `split-${splitOrientation}`,
            )}
          >
            {tabs.map((tab) => {
              const split = tab.id === splitTabId
              return (
                <div
                  key={tab.id}
                  className={cn(
                    'tab-host',
                    tab.id === activeTabId && 'is-active',
                    split && 'is-split',
                  )}
                  aria-hidden={tab.id !== activeTabId && !split}
                  onMouseDown={() => {
                    if (split) focusTab(tab.id)
                  }}
                >
                  <SessionView
                    tab={tab}
                    active={tab.id === activeTabId}
                    onReconnect={(target) => void handleReconnect(target)}
                    onEdit={(profile) =>
                      setConnectionEditor({ open: true, profile, protocol: profile.protocol })
                    }
                    onDuplicate={(target) => void connectProfile(target.profile)}
                    onClose={(target) => void closeTab(target.id)}
                    onDetach={handleDetach}
                  />
                </div>
              )
            })}
          </div>
        </main>
      </div>

      <Toaster />
      <TransferQueue />
      <ContextMenuHost fallback={buildShellContextMenu} />

      <ConnectionModal
        open={connectionEditor.open}
        profile={connectionEditor.profile}
        initialProtocol={connectionEditor.protocol}
        folders={folderNames}
        onClose={() => setConnectionEditor({ open: false, profile: null, protocol: 'ssh' })}
        onSubmit={handleSaveConnection}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        appInfo={appInfo}
        initialTab={settingsTab}
        onLockStatusChange={setLockStatus}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNew={() => openNewConnection()}
        onSettings={() => openSettings('appearance')}
        onImportSshConfig={() => void handleImportSshConfig()}
        onSnippets={() => setSnippetsOpen(true)}
        onOpenProfile={(profile) => void connectProfile(profile)}
      />

      <SnippetsModal open={snippetsOpen} onClose={() => setSnippetsOpen(false)} />

      <HostKeyDialog
        open={Boolean(hostKeyPrompt && !credential)}
        hostKey={hostKeyPrompt}
        loading={hostTrustLoading}
        onTrust={() => void handleTrustHost()}
        onCancel={() => {
          if (activeTab && activeTab.hostKey) {
            const key = `${activeTab.id}:${activeTab.hostKey.fingerprint}`
            setDismissedHostKeys((current) => new Set(current).add(key))
          }
        }}
      />

      <CredentialDialog
        request={credential}
        onCancel={() => {
          if (credential?.tab) {
            setDismissedAuth((current) =>
              new Set(current).add(`${credential.tab?.id}:AUTH_REQUIRED`),
            )
          }
          setCredential(null)
        }}
        onSubmit={handleCredentialSubmit}
      />

      <ConfirmDialog
        profile={deleteTarget}
        loading={deleteLoading}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteProfile()}
      />
    </div>
  )
}
