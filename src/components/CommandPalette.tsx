import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownUp,
  ArrowRight,
  Braces,
  FileCog,
  Home,
  Keyboard,
  Moon,
  Plus,
  Search,
  Settings2,
  SquareTerminal,
  Sun,
  Terminal,
} from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { useSettings } from '../store/settingsStore'
import { useTransferStore } from '../store/transferStore'
import { getProtocol, ProtocolIcon } from '../lib/protocols'
import { cn, endpointFor, relativeTime } from '../lib/utils'
import type { Profile } from '../types'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onNew: () => void
  onSettings: () => void
  onImportSshConfig: () => void
  onSnippets: () => void
  onOpenProfile: (profile: Profile) => void
}

type Entry =
  | {
      kind: 'action'
      id: string
      label: string
      description: string
      icon: ReactNode
      shortcut?: string
      run: () => void
    }
  | {
      kind: 'profile'
      id: string
      label: string
      description: string
      profile: Profile
      shortcut?: string
    }
  | {
      kind: 'tab'
      id: string
      label: string
      description: string
      tabId: string
      protocol: string
    }

export function CommandPalette({
  open,
  onClose,
  onNew,
  onSettings,
  onImportSshConfig,
  onSnippets,
  onOpenProfile,
}: CommandPaletteProps) {
  const profiles = useAppStore((state) => state.profiles)
  const tabs = useAppStore((state) => state.tabs)
  const setActiveTab = useAppStore((state) => state.setActiveTab)
  const activeTabId = useAppStore((state) => state.activeTabId)
  const closeTab = useAppStore((state) => state.closeTab)
  const setTransferPanel = useTransferStore((state) => state.setPanelOpen)
  const uiTheme = useSettings((state) => state.uiTheme)
  const setUiTheme = useSettings((state) => state.setUiTheme)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const resolvedTheme =
    uiTheme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : uiTheme

  const actions: Entry[] = useMemo(
    () => [
      {
        kind: 'action',
        id: 'new',
        label: 'New connection',
        description: 'Start a new SSH, SFTP, desktop or workspace session',
        icon: <Plus size={16} />,
        shortcut: 'Ctrl ⇧ N',
        run: onNew,
      },
      {
        kind: 'action',
        id: 'home',
        label: 'Go to workspace home',
        description: 'Return to your recent connections',
        icon: <Home size={16} />,
        run: () => setActiveTab(null),
      },
      {
        kind: 'action',
        id: 'settings',
        label: 'Open settings',
        description: 'Appearance, terminal design and security',
        icon: <Settings2 size={16} />,
        run: onSettings,
      },
      {
        kind: 'action',
        id: 'theme',
        label: resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        description: 'Change the interface theme',
        icon: resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />,
        run: () => setUiTheme(resolvedTheme === 'dark' ? 'light' : 'dark'),
      },
      {
        kind: 'action',
        id: 'import-ssh-config',
        label: 'Import ~/.ssh/config',
        description: 'Add hosts, identity files and jump hosts from OpenSSH',
        icon: <FileCog size={16} />,
        run: onImportSshConfig,
      },
      {
        kind: 'action',
        id: 'snippets',
        label: 'Open command snippets',
        description: 'Save and reuse commands across terminals',
        icon: <Braces size={16} />,
        run: onSnippets,
      },
      {
        kind: 'action',
        id: 'transfers',
        label: 'Open transfer queue',
        description: 'See uploads, downloads and failed transfers',
        icon: <ArrowDownUp size={16} />,
        run: () => setTransferPanel(true),
      },
      ...(activeTabId
        ? [
            {
              kind: 'action' as const,
              id: 'close-tab',
              label: 'Close active session',
              description: 'Disconnect and close the current tab',
              icon: <SquareTerminal size={16} />,
              shortcut: 'Ctrl ⇧ W',
              run: () => void closeTab(activeTabId),
            },
          ]
        : []),
    ],
    [
      activeTabId,
      closeTab,
      onImportSshConfig,
      onNew,
      onSettings,
      onSnippets,
      resolvedTheme,
      setActiveTab,
      setTransferPanel,
      setUiTheme,
    ],
  )

  const entries: Entry[] = useMemo(() => {
    const tabEntries: Entry[] = tabs.map((tab) => ({
      kind: 'tab',
      id: `tab-${tab.id}`,
      label: tab.title,
      description: `${endpointFor(tab.profile)} · ${tab.status}`,
      tabId: tab.id,
      protocol: tab.protocol,
    }))
    const profileEntries: Entry[] = profiles.map((profile) => ({
      kind: 'profile',
      id: `profile-${profile.id}`,
      label: profile.name,
      description: `${endpointFor(profile)} · ${getProtocol(profile.protocol).label} · ${relativeTime(profile.lastUsedAt)}`,
      profile,
      shortcut: getProtocol(profile.protocol).label,
    }))
    const term = query.trim().toLowerCase()
    const all = [...actions, ...tabEntries, ...profileEntries]
    if (!term) return [...actions, ...tabEntries.slice(0, 3), ...profileEntries.slice(0, 6)]
    return all.filter((entry) =>
      `${entry.label} ${entry.description}`.toLowerCase().includes(term),
    )
  }, [actions, profiles, query, tabs])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    setSelected((current) => Math.min(current, Math.max(0, entries.length - 1)))
  }, [entries.length])

  useEffect(() => {
    if (!open) return
    const element = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${selected}"]`,
    )
    element?.scrollIntoView({ block: 'nearest' })
  }, [selected, open])

  const runEntry = (entry: Entry) => {
    if (entry.kind === 'action') entry.run()
    if (entry.kind === 'tab') setActiveTab(entry.tabId)
    if (entry.kind === 'profile') onOpenProfile(entry.profile)
    onClose()
  }

  if (!open) return null

  return createPortal(
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette__search">
          <Search size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setSelected(0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                setSelected((current) => Math.min(entries.length - 1, current + 1))
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                setSelected((current) => Math.max(0, current - 1))
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                const entry = entries[selected]
                if (entry) runEntry(entry)
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              }
            }}
            placeholder="Search connections, tabs, or actions…"
            aria-label="Search commands"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette__body" ref={listRef}>
          {entries.length === 0 && (
            <div className="palette__empty">
              <Search size={22} />
              <strong>No results</strong>
              <span>Try a hostname, connection name, or "settings".</span>
            </div>
          )}
          {entries.map((entry, index) => {
            const isTab = entry.kind === 'tab'
            const isProfile = entry.kind === 'profile'
            const group =
              entry.kind === 'action'
                ? 'Actions'
                : entry.kind === 'tab'
                  ? 'Open tabs'
                  : 'Connections'
            const previous = entries[index - 1]
            const previousGroup = previous
              ? previous.kind === 'action'
                ? 'Actions'
                : previous.kind === 'tab'
                  ? 'Open tabs'
                  : 'Connections'
              : null
            return (
              <div key={entry.id}>
                {group !== previousGroup && <div className="palette__group">{group}</div>}
                <button
                  data-index={index}
                  className={cn('palette-item', selected === index && 'is-selected')}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => runEntry(entry)}
                >
                  <span className="palette-item__icon">
                    {isProfile ? (
                      <ProtocolIcon protocol={entry.profile.protocol} size={16} />
                    ) : isTab ? (
                      <Terminal size={16} />
                    ) : (
                      entry.icon
                    )}
                  </span>
                  <span className="palette-item__copy">
                    <span>
                      {entry.label}
                      {isTab && <em>open</em>}
                    </span>
                    <small>{entry.description}</small>
                  </span>
                  {entry.kind === 'profile' ? (
                    <span className="palette-item__protocol">{getProtocol(entry.profile.protocol).label}</span>
                  ) : entry.kind === 'tab' ? (
                    <span className="palette-item__protocol">open</span>
                  ) : (
                    entry.shortcut && <kbd>{entry.shortcut}</kbd>
                  )}
                  <ArrowRight size={14} className="palette-item__arrow" />
                </button>
              </div>
            )
          })}
        </div>
        <div className="palette__footer">
          <span>
            <Keyboard size={13} /> Enter to open
          </span>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>Esc</kbd> to close
          </span>
          <span className="palette__brand">bwSSH workspace</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
