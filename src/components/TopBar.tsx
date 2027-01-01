import {
  ArrowDownUp,
  Copy,
  ExternalLink,
  Home,
  Moon,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  Sun,
  X,
} from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { useSettings } from '../store/settingsStore'
import { useTransferStore } from '../store/transferStore'
import { openContextMenu } from '../store/contextMenuStore'
import { copyTextToClipboard } from '../lib/clipboard'
import { isDesktop } from '../lib/api'
import { ProtocolTile } from './ProtocolTile'
import { IconButton, StatusDot } from './ui'
import { cn, endpointFor } from '../lib/utils'
import type { SessionTab } from '../types'

interface TopBarProps {
  onNew: () => void
  onPalette: () => void
  onSettings: () => void
  onReconnect: (tab: SessionTab) => void
  onDetach: (tab: SessionTab) => void
  compactTabs: boolean
}

function Tab({
  tab,
  active,
  onSelect,
  onClose,
  onReconnect,
  onDetach,
}: {
  tab: SessionTab
  active: boolean
  onSelect: () => void
  onClose: () => void
  onReconnect: () => void
  onDetach: () => void
}) {
  return (
    <div
      className={cn('tab', active && 'is-active')}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onSelect()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const address = endpointFor(tab.profile)
        openContextMenu({
          x: event.clientX,
          y: event.clientY,
          header: {
            title: tab.title,
            subtitle: address,
            icon: <ProtocolTile protocol={tab.protocol} size="sm" />,
          },
          items: [
            {
              id: 'reconnect',
              label: 'Reconnect',
              icon: <RefreshCw size={14} />,
              disabled: tab.status === 'connecting' || tab.status === 'external',
              onSelect: onReconnect,
            },
            {
              id: 'copy-address',
              label: 'Copy address',
              icon: <Copy size={14} />,
              onSelect: () =>
                void copyTextToClipboard(address, {
                  title: 'Address copied',
                  message: address,
                }),
            },
            ...(isDesktop && tab.status !== 'external'
              ? [
                  {
                    id: 'detach',
                    label: 'Open in a new window',
                    icon: <ExternalLink size={14} />,
                    onSelect: onDetach,
                  },
                ]
              : []),
            { id: 'tab-separator', separator: true as const },
            {
              id: 'close',
              label: 'Close tab',
              icon: <X size={14} />,
              hint: 'Ctrl+Shift+W',
              onSelect: onClose,
            },
          ],
        })
      }}
      title={`${tab.title} · ${endpointFor(tab.profile)}`}
    >
      <span className="tab__icon">
        <ProtocolTile protocol={tab.protocol} size="xs" />
        <span className={cn('tab__status', `is-${tab.status}`)} />
      </span>
      <span className="tab__copy">
        <span className="tab__title">{tab.title}</span>
        <span className="tab__subtitle">
          {tab.status === 'connecting'
            ? tab.detail || 'Connecting…'
            : tab.status === 'error'
              ? 'Connection failed'
              : tab.status === 'external'
                ? 'External window'
                : tab.status === 'closed' || tab.status === 'disconnected'
                  ? tab.status === 'closed'
                    ? 'Session closed'
                    : 'Disconnected'
                  : endpointFor(tab.profile)}
        </span>
      </span>
      <span className={cn('tab__dot', `is-${tab.status}`)} />
      <button
        className="tab__close"
        aria-label={`Close ${tab.title}`}
        onClick={(event) => {
          event.stopPropagation()
          onClose()
        }}
      >
        <X size={13} />
      </button>
    </div>
  )
}

export function TopBar({
  onNew,
  onPalette,
  onSettings,
  onReconnect,
  onDetach,
  compactTabs,
}: TopBarProps) {
  const tabs = useAppStore((state) => state.tabs)
  const activeTabId = useAppStore((state) => state.activeTabId)
  const focusTab = useAppStore((state) => state.focusTab)
  const closeTab = useAppStore((state) => state.closeTab)
  const uiTheme = useSettings((state) => state.uiTheme)
  const setUiTheme = useSettings((state) => state.setUiTheme)
  const broadcastInput = useSettings((state) => state.broadcastInput)
  const updateSettings = useSettings((state) => state.update)
  const transfers = useTransferStore((state) => state.jobs)
  const setTransferPanel = useTransferStore((state) => state.setPanelOpen)
  const activeTransfers = transfers.filter(
    (job) => job.status === 'queued' || job.status === 'running',
  ).length
  const terminalCount = tabs.filter(
    (tab) => tab.capabilities.terminal && tab.status === 'connected',
  ).length
  const resolvedTheme =
    uiTheme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : uiTheme

  return (
    <header className="topbar">
      <div className="topbar__tabs">
        <button
          className={cn('home-tab', !activeTabId && 'is-active')}
          onClick={() => useAppStore.getState().setActiveTab(null)}
          title="Workspace home"
        >
          <Home size={16} />
          {!compactTabs && <span>Home</span>}
        </button>
        <div className="tab-strip">
          {tabs.map((tab) => (
            <Tab
              key={tab.id}
              tab={tab}
              active={activeTabId === tab.id}
              onSelect={() => focusTab(tab.id)}
              onClose={() => void closeTab(tab.id)}
              onReconnect={() => onReconnect(tab)}
              onDetach={() => onDetach(tab)}
            />
          ))}
        </div>
        <button className="tab-add" onClick={onNew} title="New connection (Ctrl+Shift+N)">
          <Plus size={16} />
        </button>
      </div>
      <div className="topbar__tools">
        <button className="command-hint" onClick={onPalette} title="Search sessions and actions">
          <Search size={15} />
          <span>Search</span>
          <kbd>Ctrl ⇧ P</kbd>
        </button>
        <IconButton
          label={resolvedTheme === 'dark' ? 'Use light theme' : 'Use dark theme'}
          onClick={() => setUiTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        >
          {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </IconButton>
        <button
          className={cn('topbar-utility', broadcastInput && 'is-active')}
          onClick={() => updateSettings({ broadcastInput: !broadcastInput })}
          disabled={terminalCount < 2}
          title={
            terminalCount < 2
              ? 'Open two connected terminals to broadcast input'
              : 'Broadcast typing to every connected terminal'
          }
          aria-pressed={broadcastInput}
        >
          <Radio size={16} />
          {broadcastInput && <span className="topbar-utility__dot" />}
        </button>
        <button
          className="topbar-utility topbar-utility--badge"
          onClick={() => setTransferPanel(true)}
          title="Transfer queue"
        >
          <ArrowDownUp size={16} />
          {activeTransfers > 0 && (
            <span className="topbar-utility__badge">{activeTransfers}</span>
          )}
        </button>
        <IconButton label="Settings" onClick={onSettings}>
          <Settings2 size={17} />
        </IconButton>
        <div className="topbar__avatar" title="Local workspace">
          BW
          <StatusDot status="connected" />
        </div>
      </div>
    </header>
  )
}
