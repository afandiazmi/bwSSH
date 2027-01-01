import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import {
  ArrowUpRight,
  Braces,
  Copy,
  ExternalLink,
  FolderTree,
  Lock,
  MoreHorizontal,
  PanelRight,
  Pencil,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  TerminalSquare,
  UploadCloud,
  Waypoints,
  X,
} from 'lucide-react'
import type { Profile, SessionTab } from '../types'
import { isDesktop, normalizeError } from '../lib/api'
import { api } from '../lib/api'
import { copyTextToClipboard } from '../lib/clipboard'
import { useToasts } from '../store/toastStore'
import { useAppStore } from '../store/appStore'
import { useSettings } from '../store/settingsStore'
import { openContextMenu, type ContextMenuEntry } from '../store/contextMenuStore'
import { ProtocolIcon, getProtocol } from '../lib/protocols'
import { cn, endpointFor, isEditableTarget, protocolName, shellQuote, textToBase64 } from '../lib/utils'
import { Button, IconButton, Modal, StatusDot } from './ui'
import { TerminalPane } from './TerminalPane'
import { FileBrowser } from './FileBrowser'
import { RemoteStatsBar } from './RemoteStatsBar'
import { TunnelManager } from './TunnelManager'
import { SnippetsModal } from './SnippetsModal'

interface SessionViewProps {
  tab: SessionTab
  active: boolean
  onReconnect: (tab: SessionTab) => void
  onEdit: (profile: Profile) => void
  onDuplicate: (tab: SessionTab) => void
  onClose: (tab: SessionTab) => void
  onDetach?: (tab: SessionTab) => void
}

function statusLabel(tab: SessionTab): string {
  if (tab.status === 'connected') return 'Connected'
  if (tab.status === 'connecting') return tab.detail || 'Connecting…'
  if (tab.status === 'error') return 'Connection failed'
  if (tab.status === 'external') return 'External window'
  if (tab.status === 'closed') return 'Closed'
  return 'Disconnected'
}

const SHELL_CWD_HOOK =
  'if [ -n "$BASH_VERSION" ]; then ' +
  "stty -echo 2>/dev/null; __bwssh_cwd() { printf '\\033]7;file://%s%s\\033\\\\' \"${HOSTNAME:-localhost}\" \"$PWD\"; }; " +
  'case "$PROMPT_COMMAND" in *__bwssh_cwd*) ;; *) PROMPT_COMMAND="__bwssh_cwd${PROMPT_COMMAND:+;$PROMPT_COMMAND}";; esac; ' +
  "__bwssh_cwd; stty echo 2>/dev/null; printf '\\033[2K\\r'; " +
  'elif [ -n "$ZSH_VERSION" ]; then ' +
  "stty -echo 2>/dev/null; __bwssh_cwd() { printf '\\033]7;file://%s%s\\033\\\\' \"${HOSTNAME:-localhost}\" \"$PWD\"; }; " +
  'precmd_functions+=(__bwssh_cwd); __bwssh_cwd; stty echo 2>/dev/null; ' +
  "printf '\\033[2K\\r'; fi" +
  '\r'

const SFTP_DRAWER_WIDTH_KEY = 'bwssh-sftp-drawer-width'

function clampDrawerWidth(width: number, containerWidth: number): number {
  const max = Math.max(320, Math.min(900, containerWidth - 240))
  const min = Math.min(360, max)
  return Math.min(Math.max(width, min), max)
}

function readStoredDrawerWidth(): number | null {
  try {
    const stored = Number.parseInt(
      window.localStorage.getItem(SFTP_DRAWER_WIDTH_KEY) ?? '',
      10,
    )
    return Number.isFinite(stored) && stored >= 280 ? stored : null
  } catch {
    return null
  }
}

function ExternalPanel({ tab, onReconnect }: { tab: SessionTab; onReconnect: () => void }) {
  const meta = getProtocol(tab.protocol)
  const title =
    tab.status === 'error'
      ? 'The external window could not open'
      : tab.protocol === 'rdp'
        ? 'Your desktop is open'
        : tab.protocol === 'vnc'
          ? 'Your VNC session is open'
          : tab.protocol === 'browser'
            ? 'This page is open in your browser'
            : 'Your folder is open'
  return (
    <div className="external-panel">
      <div className="external-panel__glow" />
      <div className="external-panel__icon">
        <ProtocolIcon protocol={tab.protocol} size={38} />
      </div>
      <span className={cn('tier-chip', `tier-chip--${meta.tier}`)}>
        {meta.tier === 'system' ? 'System app' : 'External'}
      </span>
      <h2>{title}</h2>
      <p>
        {tab.status === 'error'
          ? tab.error
          : tab.detail ||
            `${protocolName(tab.protocol)} is handled by a trusted app on this computer. bwSSH stays out of the way.`}
      </p>
      <div className="external-panel__endpoint">
        <Server size={14} />
        <span>{endpointFor(tab.profile)}</span>
        {tab.capabilities.secure && (
          <span className="secure-chip">
            <Lock size={11} /> encrypted
          </span>
        )}
      </div>
      <div className="external-panel__actions">
        <button className="external-action external-action--primary" onClick={onReconnect}>
          <ExternalLink size={15} />
          Open again
        </button>
        <span className="external-panel__hint">
          Close this tab whenever you're finished — it won't affect the external window.
        </span>
      </div>
    </div>
  )
}

export function SessionView({
  tab,
  active,
  onReconnect,
  onEdit,
  onDuplicate,
  onClose,
  onDetach,
}: SessionViewProps) {
  const [filesOpen, setFilesOpen] = useState(tab.protocol === 'sftp')
  const [searchOpen, setSearchOpen] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [remotePath, setRemotePath] = useState<string>('')
  const [terminalCwd, setTerminalCwd] = useState('')
  const [pendingUploads, setPendingUploads] = useState<string[]>([])
  const [tunnelsOpen, setTunnelsOpen] = useState(false)
  const [snippetsOpen, setSnippetsOpen] = useState(false)
  const [splitOpen, setSplitOpen] = useState(false)
  const [splitOrientation, setSplitOrientation] = useState<'row' | 'column'>('row')
  const [fileDrawerWidth, setFileDrawerWidth] = useState<number | null>(
    readStoredDrawerWidth,
  )
  const menuRef = useRef<HTMLDivElement>(null)
  const sessionBodyRef = useRef<HTMLDivElement>(null)
  const fileDrawerRef = useRef<HTMLElement>(null)
  const cwdHookSent = useRef(false)
  const addToast = useToasts((state) => state.add)
  const settings = useSettings()
  const tabs = useAppStore((state) => state.tabs)
  const splitTabId = useAppStore((state) => state.splitTabId)
  const setSplit = useAppStore((state) => state.setSplit)
  const clearSplit = useAppStore((state) => state.clearSplit)

  const canBrowseFiles = tab.capabilities.files
  const canType = tab.capabilities.terminal
  const isBusy = tab.status === 'connecting'
  const displayPath = remotePath || terminalCwd

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])

  useEffect(() => {
    if (tab.protocol === 'sftp') setFilesOpen(true)
  }, [tab.protocol])

  useEffect(() => {
    cwdHookSent.current = false
    setTerminalCwd('')
  }, [tab.id])

  useEffect(() => {
    if (
      !settings.followTerminalCwd ||
      !isDesktop ||
      tab.protocol !== 'ssh' ||
      tab.status !== 'connected' ||
      !tab.capabilities.terminal ||
      cwdHookSent.current
    ) {
      return
    }
    cwdHookSent.current = true
    const timer = window.setTimeout(() => {
      void api.write(tab.id, textToBase64(SHELL_CWD_HOOK)).catch(() => {
        cwdHookSent.current = false
      })
    }, 450)
    return () => window.clearTimeout(timer)
  }, [
    settings.followTerminalCwd,
    tab.id,
    tab.protocol,
    tab.status,
    tab.capabilities.terminal,
  ])

  useEffect(() => {
    if (!isDesktop || !active) return
    let unlisten: (() => void) | undefined
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (!active) return
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          if (tab.capabilities.files) setDropActive(true)
          return
        }
        if (event.payload.type === 'leave') {
          setDropActive(false)
          return
        }
        if (event.payload.type === 'drop') {
          setDropActive(false)
          const paths = event.payload.paths
          if (!paths?.length) return
          if (!tab.capabilities.files) {
            addToast({
              kind: 'info',
              title: 'File transfer needs SSH or SFTP',
              message: 'Open an SSH or SFTP session to drop files onto a server.',
            })
            return
          }
          if (tab.status !== 'connected') {
            addToast({
              kind: 'info',
              title: 'Still connecting',
              message: 'Wait for the secure session to be ready, then drop the files again.',
            })
            return
          }
          setFilesOpen(true)
          setPendingUploads(paths)
        }
      })
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => undefined)
    return () => unlisten?.()
  }, [active, tab.status, tab.capabilities.files, addToast])

  useEffect(() => {
    if (!pendingUploads.length || filesOpen) return
    setFilesOpen(true)
  }, [pendingUploads, filesOpen])

  useLayoutEffect(() => {
    const body = sessionBodyRef.current
    if (!body) return
    const fit = () => {
      const containerWidth = body.getBoundingClientRect().width
      if (containerWidth <= 0) return
      setFileDrawerWidth((current) => {
        if (current == null) return current
        const next = clampDrawerWidth(current, containerWidth)
        return Math.abs(next - current) < 1 ? current : next
      })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(body)
    return () => observer.disconnect()
  }, [])

  const retry = () => onReconnect(tab)

  const openTerminalHere = (path: string) => {
    if (!tab.capabilities.terminal || tab.status !== 'connected') return
    const command = `cd -- ${shellQuote(path)}\r`
    void api
      .write(tab.id, textToBase64(command))
      .then(() => {
        setFilesOpen(false)
        setTerminalCwd(path)
        addToast({ kind: 'info', title: 'Terminal moved', message: path })
      })
      .catch(() => {
        addToast({
          kind: 'error',
          title: 'Could not move terminal',
          message: 'The session may no longer be connected.',
        })
      })
  }

  const reconnectSupported = tab.status !== 'connected' && tab.status !== 'connecting'

  const copyDetails = async () => {
    const details = [
      `${protocolName(tab.protocol)} ${tab.title}`,
      endpointFor(tab.profile),
      tab.profile.description,
    ]
      .filter(Boolean)
      .join('\n')
    await copyTextToClipboard(details, { title: 'Connection details copied' })
    setMenuOpen(false)
  }

  const beginDrawerResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const drawer = fileDrawerRef.current
    const body = sessionBodyRef.current
    if (!drawer || !body) return
    event.preventDefault()
    const startX = event.clientX
    const startWidth = drawer.getBoundingClientRect().width
    const containerWidth = body.getBoundingClientRect().width
    let latest = startWidth
    const move = (moveEvent: PointerEvent) => {
      latest = clampDrawerWidth(
        startWidth + startX - moveEvent.clientX,
        containerWidth,
      )
      setFileDrawerWidth(latest)
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      document.body.classList.remove('is-resizing-sftp')
      try {
        window.localStorage.setItem(SFTP_DRAWER_WIDTH_KEY, String(Math.round(latest)))
      } catch {
        // The width still applies for this session.
      }
    }
    document.body.classList.add('is-resizing-sftp')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
  }

  const nudgeDrawer = (delta: number) => {
    const drawer = fileDrawerRef.current
    const body = sessionBodyRef.current
    if (!drawer || !body) return
    const next = clampDrawerWidth(
      drawer.getBoundingClientRect().width + delta,
      body.getBoundingClientRect().width,
    )
    setFileDrawerWidth(next)
    try {
      window.localStorage.setItem(SFTP_DRAWER_WIDTH_KEY, String(Math.round(next)))
    } catch {
      // The width still applies for this session.
    }
  }

  const onDrawerResizeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    nudgeDrawer(event.key === 'ArrowLeft' ? 24 : -24)
  }

  const resetDrawerWidth = () => {
    setFileDrawerWidth(null)
    try {
      window.localStorage.removeItem(SFTP_DRAWER_WIDTH_KEY)
    } catch {
      // Keep the reset for this session.
    }
  }

  const openSessionContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      isEditableTarget(event.target) ||
      (event.target instanceof Element && event.target.closest('.session-menu'))
    ) {
      return
    }
    event.preventDefault()
    const items: ContextMenuEntry[] = [
      {
        id: 'reconnect',
        label: 'Reconnect',
        icon: <RotateCcw size={14} />,
        disabled: !reconnectSupported,
        onSelect: retry,
      },
      {
        id: 'copy-details',
        label: 'Copy connection details',
        icon: <Copy size={14} />,
        onSelect: () => void copyDetails(),
      },
      {
        id: 'duplicate',
        label: 'Duplicate session',
        icon: <ArrowUpRight size={14} />,
        onSelect: () => onDuplicate(tab),
      },
      { id: 'session-separator-1', separator: true },
      ...(tab.capabilities.terminal
        ? [
            {
              id: 'snippets',
              label: 'Snippets…',
              icon: <Braces size={14} />,
              onSelect: () => setSnippetsOpen(true),
            },
          ]
        : []),
      ...(tab.protocol === 'ssh' || tab.protocol === 'sftp'
        ? [
            {
              id: 'tunnels',
              label: 'Port forwarding…',
              icon: <Waypoints size={14} />,
              disabled: tab.status !== 'connected',
              onSelect: () => setTunnelsOpen(true),
            },
          ]
        : []),
      {
        id: 'split',
        label: splitTabId === tab.id ? 'Close split' : 'Split screen',
        icon: <PanelRight size={14} />,
        onSelect: () => {
          if (splitTabId === tab.id) clearSplit()
          else setSplitOpen(true)
        },
      },
      ...(isDesktop && onDetach
        ? [
            {
              id: 'detach',
              label: 'Move to new window',
              icon: <PictureInPicture2 size={14} />,
              onSelect: () => onDetach(tab),
            },
          ]
        : []),
      { id: 'session-separator-2', separator: true },
      {
        id: 'close',
        label: 'Close session',
        icon: <X size={14} />,
        danger: true,
        onSelect: () => onClose(tab),
      },
    ]

    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      header: {
        title: tab.title,
        subtitle: `${protocolName(tab.protocol)} · ${endpointFor(tab.profile)}`,
        icon: <ProtocolIcon protocol={tab.protocol} size={18} />,
      },
      items,
    })
  }

  return (
    <section
      className={cn('session-view', active && 'is-active')}
      onContextMenu={openSessionContextMenu}
    >
      <header className="session-head">
        <div className="session-head__identity">
          <span className="session-head__protocol">
            <ProtocolIcon protocol={tab.protocol} size={19} />
          </span>
          <div className="session-head__copy">
            <div className="session-head__title-row">
              <h1>{tab.title}</h1>
              <span className={cn('connection-chip', `is-${tab.status}`)}>
                {tab.status === 'connecting' ? (
                  <span className="connection-spinner" />
                ) : (
                  <StatusDot status={tab.status} />
                )}
                {statusLabel(tab)}
              </span>
              {tab.capabilities.secure && tab.status === 'connected' && (
                <span className="secure-chip">
                  <Lock size={11} /> encrypted
                </span>
              )}
            </div>
            <div className="session-head__meta">
              <span>{endpointFor(tab.profile)}</span>
              <span className="meta-sep">·</span>
              <span>{protocolName(tab.protocol)}</span>
              {remotePath && filesOpen && tab.protocol === 'ssh' && (
                <>
                  <span className="meta-sep">·</span>
                  <span className="session-head__path">{remotePath}</span>
                </>
              )}
              {terminalCwd && settings.followTerminalCwd && !filesOpen && (
                <>
                  <span className="meta-sep">·</span>
                  <span className="session-head__path">{terminalCwd}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="session-head__actions">
          {reconnectSupported && (
            <button className="session-retry" onClick={retry}>
              <RotateCcw size={14} />
              Reconnect
            </button>
          )}
          {canType && tab.status === 'connected' && (
            <IconButton
              label={searchOpen ? 'Close terminal search' : 'Find in terminal (Ctrl+F)'}
              onClick={() => setSearchOpen((open) => !open)}
              active={searchOpen}
            >
              <Search size={16} />
            </IconButton>
          )}
          {canBrowseFiles && tab.capabilities.terminal && (
            <button
              className={cn('files-toggle', filesOpen && 'is-active')}
              onClick={() => setFilesOpen((open) => !open)}
            >
              <FolderTree size={15} />
              <span>Files</span>
              {filesOpen && <span className="files-toggle__dot" />}
            </button>
          )}
          <div className="session-menu-wrap" ref={menuRef}>
            <IconButton label="Session actions" onClick={() => setMenuOpen((open) => !open)}>
              <MoreHorizontal size={17} />
            </IconButton>
            {menuOpen && (
              <div className="session-menu">
                <button onClick={() => { onEdit(tab.profile); setMenuOpen(false) }}>
                  <Pencil size={14} /> Edit connection
                </button>
                <button onClick={copyDetails}>
                  <Copy size={14} /> Copy details
                </button>
                <button
                  onClick={() => {
                    onDuplicate(tab)
                    setMenuOpen(false)
                  }}
                >
                  <ArrowUpRight size={14} /> Duplicate session
                </button>
                <div className="session-menu__separator" />
                {tab.capabilities.terminal && (
                  <button
                    onClick={() => {
                      setSnippetsOpen(true)
                      setMenuOpen(false)
                    }}
                  >
                    <Braces size={14} /> Snippets
                  </button>
                )}
                {(tab.protocol === 'ssh' || tab.protocol === 'sftp') && (
                  <button
                    onClick={() => {
                      setTunnelsOpen(true)
                      setMenuOpen(false)
                    }}
                    disabled={tab.status !== 'connected'}
                  >
                    <Waypoints size={14} /> Port forwarding
                  </button>
                )}
                {tabs.length >= 1 && (
                  <button
                    onClick={() => {
                      setSplitOpen(true)
                      setMenuOpen(false)
                    }}
                  >
                    <PanelRight size={14} /> Split screen
                  </button>
                )}
                {splitTabId === tab.id && (
                  <button
                    onClick={() => {
                      clearSplit()
                      setMenuOpen(false)
                    }}
                  >
                    <PanelRight size={14} /> Close split
                  </button>
                )}
                {isDesktop && onDetach && (
                  <button
                    onClick={() => {
                      onDetach(tab)
                      setMenuOpen(false)
                    }}
                  >
                    <PictureInPicture2 size={14} /> Move to new window
                  </button>
                )}
                <div className="session-menu__separator" />
                <button
                  className="is-danger"
                  onClick={() => {
                    onClose(tab)
                    setMenuOpen(false)
                  }}
                >
                  <X size={14} /> Close tab
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {tab.status === 'error' && (
        <div className="session-alert">
          <span className="session-alert__icon">!</span>
          <div>
            <strong>{tab.errorCode === 'AUTH_REQUIRED' ? 'Credentials needed' : 'Could not connect'}</strong>
            <p>{tab.error}</p>
          </div>
          <button onClick={retry}>
            <RefreshCw size={14} /> Try again
          </button>
        </div>
      )}

      <div
        className={cn(
          'session-body',
          filesOpen && canBrowseFiles && 'has-files',
          tab.capabilities.external && 'is-external',
        )}
        ref={sessionBodyRef}
        onDragOver={(event) => {
          if (!isDesktop && canBrowseFiles) {
            event.preventDefault()
            setDropActive(true)
          }
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDropActive(false)
        }}
        onDrop={(event) => {
          if (isDesktop) return
          event.preventDefault()
          setDropActive(false)
          if (!canBrowseFiles) {
            addToast({
              kind: 'info',
              title: 'File transfer needs SSH or SFTP',
              message: 'Permissions and paths are only available in a secure session.',
            })
            return
          }
          const files = Array.from(event.dataTransfer.files)
          if (!files.length) return
          setFilesOpen(true)
          setPendingUploads(files.map((file) => file.name))
        }}
      >
        {tab.capabilities.external ? (
          <ExternalPanel tab={tab} onReconnect={retry} />
        ) : tab.protocol === 'sftp' ? (
          <div className="sftp-full">
            <FileBrowser
              tab={tab}
              compact={false}
              initialPath={remotePath || null}
              followPath={settings.followTerminalCwd ? terminalCwd : null}
              pendingUploads={pendingUploads}
              onPendingConsumed={() => setPendingUploads([])}
              onPathChange={setRemotePath}
            />
          </div>
        ) : (
          <div className="terminal-stage">
            {canType ? (
              <TerminalPane
                tab={tab}
                active={active}
                searchOpen={searchOpen}
                onSearchOpen={() => setSearchOpen(true)}
                onSearchClose={() => setSearchOpen(false)}
                onCwdChange={setTerminalCwd}
              />
            ) : (
              <div className="file-stage-placeholder">
                <TerminalSquare size={30} />
                <h3>{isBusy ? 'Connecting…' : 'Session unavailable'}</h3>
              </div>
            )}
            {isBusy && (
              <div className="terminal-connecting">
                <span className="terminal-connecting__orb" />
                <div>
                  <strong>{tab.detail || 'Opening a secure channel…'}</strong>
                  <span>{endpointFor(tab.profile)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {tab.protocol === 'ssh' && filesOpen && canBrowseFiles && (
          <>
            <div
              className="file-drawer-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize SFTP panel"
              title="Drag to resize · Double-click to reset"
              tabIndex={0}
              onPointerDown={beginDrawerResize}
              onKeyDown={onDrawerResizeKeyDown}
              onDoubleClick={resetDrawerWidth}
            >
              <span className="file-drawer-resizer__grip" />
            </div>
            <aside
              className="file-drawer"
              ref={fileDrawerRef}
              style={fileDrawerWidth ? { width: fileDrawerWidth } : undefined}
            >
              <FileBrowser
                tab={tab}
                compact
                initialPath={remotePath || null}
                followPath={settings.followTerminalCwd ? terminalCwd : null}
                onClose={() => setFilesOpen(false)}
                pendingUploads={pendingUploads}
                onPendingConsumed={() => setPendingUploads([])}
                onPathChange={setRemotePath}
                onOpenTerminalHere={openTerminalHere}
              />
            </aside>
          </>
        )}

        {dropActive && (
          <div className="drop-overlay">
            <div className="drop-overlay__card">
              <span className="drop-overlay__icon">
                <UploadCloud size={28} />
              </span>
              <h3>Drop to upload</h3>
              <p>
                {remotePath ? (
                  <>
                    Files will land in <code>{remotePath}</code>
                  </>
                ) : (
                  'Files will upload to the current remote folder.'
                )}
              </p>
            </div>
          </div>
        )}
      </div>

      <footer
        className={cn(
          'session-foot',
          (tab.protocol === 'ssh' || tab.protocol === 'sftp') &&
            tab.status === 'connected' &&
            'session-foot--monitor',
        )}
      >
        {(tab.protocol === 'ssh' || tab.protocol === 'sftp') && tab.status === 'connected' ? (
          <div className="session-foot__left">
            <span className="foot-dot is-live" />
            <span className="foot-live">Connected</span>
            {tab.stats ? (
              <RemoteStatsBar stats={tab.stats} error={tab.statsError} />
            ) : tab.statsError ? (
              <RemoteStatsBar error={tab.statsError} />
            ) : (
              <span className="remote-stats__waiting">
                <span className="mini-spinner" />
                Reading server stats…
              </span>
            )}
          </div>
        ) : (
          <div className="session-foot__left">
            <span className={cn('foot-dot', tab.status === 'connected' && 'is-live')} />
            <span>
              {tab.status === 'connected'
                ? tab.capabilities.secure
                  ? 'Encrypted session'
                  : 'Session active'
                : statusLabel(tab)}
            </span>
            {tab.capabilities.secure && (
              <>
                <span className="foot-sep" />
                <Lock size={11} />
                <span>{tab.protocol === 'ssh' ? 'SSH-2' : protocolName(tab.protocol)}</span>
              </>
            )}
          </div>
        )}
        <div className="session-foot__right">
          {canType && (
            <>
              <span>UTF-8</span>
              <span className="foot-sep" />
              <span>xterm-256color</span>
              <span className="foot-sep" />
            </>
          )}
          <span>{displayPath || endpointFor(tab.profile)}</span>
        </div>
      </footer>

      <TunnelManager
        tab={tab}
        open={tunnelsOpen}
        onClose={() => setTunnelsOpen(false)}
      />

      <SnippetsModal
        open={snippetsOpen}
        onClose={() => setSnippetsOpen(false)}
        tab={tab}
      />

      <Modal
        open={splitOpen}
        onClose={() => setSplitOpen(false)}
        size="sm"
        title="Split screen"
        description="Keep another session visible beside this one."
        footer={
          <>
            <Button variant="ghost" onClick={() => setSplitOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                void useAppStore
                  .getState()
                  .openProfile(tab.profile)
                  .then((sessionId) => {
                    setSplit(sessionId, splitOrientation)
                    setSplitOpen(false)
                  })
              }}
            >
              Duplicate this session
            </Button>
          </>
        }
      >
        <div className="split-orientation">
          <button
            className={cn(splitOrientation === 'row' && 'is-active')}
            onClick={() => setSplitOrientation('row')}
          >
            <PanelRight size={15} /> Side by side
          </button>
          <button
            className={cn(splitOrientation === 'column' && 'is-active')}
            onClick={() => setSplitOrientation('column')}
          >
            <PanelRight size={15} className="is-down" /> Stacked
          </button>
        </div>
        <div className="split-list">
          {tabs
            .filter((item) => item.id !== tab.id)
            .map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  setSplit(item.id, splitOrientation)
                  setSplitOpen(false)
                }}
              >
                <ProtocolIcon protocol={item.protocol} size={15} />
                <span>
                  <strong>{item.title}</strong>
                  <small>{endpointFor(item.profile)}</small>
                </span>
              </button>
            ))}
          {tabs.filter((item) => item.id !== tab.id).length === 0 && (
            <p className="split-list__empty">No other tabs are open yet.</p>
          )}
        </div>
      </Modal>
    </section>
  )
}
