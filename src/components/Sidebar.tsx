import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderClosed,
  FolderOpen,
  MoreHorizontal,
  Moon,
  Pencil,
  Play,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Sun,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Wifi,
  X,
} from 'lucide-react'
import { useAppStore } from '../store/appStore'
import { useSettings } from '../store/settingsStore'
import { openContextMenu } from '../store/contextMenuStore'
import { copyTextToClipboard } from '../lib/clipboard'
import { Brand } from './Brand'
import { IconButton } from './ui'
import { ProtocolTile } from './ProtocolTile'
import { getProtocol } from '../lib/protocols'
import { cn, endpointFor } from '../lib/utils'
import type { Profile } from '../types'

interface SidebarProps {
  collapsed: boolean
  onToggle: () => void
  onNew: () => void
  onOpenProfile: (profile: Profile) => void
  onEditProfile: (profile: Profile) => void
  onDeleteProfile: (profile: Profile) => void
  onSettings: () => void
  onAiAccess: () => void
  onHome: () => void
}

interface ProfileRowProps {
  profile: Profile
  collapsed: boolean
  active: boolean
  openCount: number
  connected: boolean
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
  onFavorite: () => void
}

function ProfileMenu({
  profile,
  onEdit,
  onDelete,
  onFavorite,
  onClose,
}: {
  profile: Profile
  onEdit: () => void
  onDelete: () => void
  onFavorite: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [onClose])
  return (
    <div className="profile-menu" ref={ref} onClick={(event) => event.stopPropagation()}>
      <button
        onClick={() => {
          onEdit()
          onClose()
        }}
      >
        <Pencil size={14} /> Edit connection
      </button>
      <button
        onClick={() => {
          onFavorite()
          onClose()
        }}
      >
        <Star size={14} /> {profile.favorite ? 'Remove from favorites' : 'Add to favorites'}
      </button>
      <button
        className="profile-menu__danger"
        onClick={() => {
          onDelete()
          onClose()
        }}
      >
        <Trash2 size={14} /> Delete
      </button>
    </div>
  )
}

function ProfileRow({
  profile,
  collapsed,
  active,
  openCount,
  connected,
  onOpen,
  onEdit,
  onDelete,
  onFavorite,
}: ProfileRowProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const meta = getProtocol(profile.protocol)
  const openProfileContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('.profile-menu')) return
    event.preventDefault()
    event.stopPropagation()
    const address = endpointFor(profile)
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      header: {
        title: profile.name,
        subtitle: address,
        icon: <ProtocolTile protocol={profile.protocol} size="sm" />,
      },
      items: [
        {
          id: 'open',
          label: openCount > 0 ? 'Open another session' : 'Connect',
          icon: <Play size={14} />,
          onSelect: onOpen,
        },
        {
          id: 'edit',
          label: 'Edit connection…',
          icon: <Pencil size={14} />,
          onSelect: onEdit,
        },
        {
          id: 'favorite',
          label: profile.favorite ? 'Remove from favorites' : 'Add to favorites',
          icon: <Star size={14} />,
          onSelect: onFavorite,
        },
        { id: 'profile-separator-1', separator: true },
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
        {
          id: 'close-sessions',
          label: 'Close open sessions',
          icon: <X size={14} />,
          disabled: openCount === 0,
          onSelect: () => void useAppStore.getState().closeTabsForProfile(profile.id),
        },
        { id: 'profile-separator-2', separator: true },
        {
          id: 'delete',
          label: 'Delete connection…',
          icon: <Trash2 size={14} />,
          danger: true,
          onSelect: onDelete,
        },
      ],
    })
  }
  return (
    <div
      className={cn(
        'profile-row',
        active && 'is-active',
        collapsed && 'profile-row--collapsed',
      )}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onContextMenu={openProfileContextMenu}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
        }
      }}
      title={collapsed ? `${profile.name} · ${endpointFor(profile)}` : undefined}
    >
      <span className="profile-row__icon">
        <ProtocolTile protocol={profile.protocol} size={collapsed ? 'sm' : 'sm'} />
        {openCount > 0 && (
          <span className={cn('profile-row__live', connected ? 'is-connected' : 'is-pending')} />
        )}
      </span>
      {!collapsed && (
        <>
          <span className="profile-row__copy">
            <span className="profile-row__name">
              {profile.favorite && <Star size={11} className="profile-row__star" />}
              {profile.name}
            </span>
            <span className="profile-row__endpoint">{endpointFor(profile)}</span>
          </span>
          <button
            type="button"
            className="profile-row__more"
            aria-label={`Actions for ${profile.name}`}
            onClick={(event) => {
              event.stopPropagation()
              setMenuOpen((open) => !open)
            }}
          >
            <MoreHorizontal size={15} />
          </button>
          {menuOpen && (
            <ProfileMenu
              profile={profile}
              onEdit={onEdit}
              onDelete={onDelete}
              onFavorite={onFavorite}
              onClose={() => setMenuOpen(false)}
            />
          )}
        </>
      )}
      {collapsed && <span className="sr-only">{meta.label}</span>}
    </div>
  )
}

export function Sidebar({
  collapsed,
  onToggle,
  onNew,
  onOpenProfile,
  onEditProfile,
  onDeleteProfile,
  onSettings,
  onAiAccess,
  onHome,
}: SidebarProps) {
  const profiles = useAppStore((state) => state.profiles)
  const tabs = useAppStore((state) => state.tabs)
  const activeTab = useAppStore((state) =>
    state.tabs.find((tab) => tab.id === state.activeTabId),
  )
  const activeProfileId = activeTab?.profile.id
  const setFavorite = useAppStore((state) => state.setFavorite)
  const uiTheme = useSettings((state) => state.uiTheme)
  const setUiTheme = useSettings((state) => state.setUiTheme)
  const [query, setQuery] = useState('')
  const [closedFolders, setClosedFolders] = useState<Set<string>>(new Set())

  const resolvedTheme =
    uiTheme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : uiTheme

  const sessionCounts = useMemo(() => {
    const counts = new Map<string, { count: number; connected: boolean }>()
    for (const tab of tabs) {
      const current = counts.get(tab.profile.id) ?? { count: 0, connected: false }
      current.count += 1
      if (tab.status === 'connected') current.connected = true
      counts.set(tab.profile.id, current)
    }
    return counts
  }, [tabs])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return profiles
    return profiles.filter((profile) => {
      const haystack = [
        profile.name,
        profile.host,
        profile.username,
        profile.folder,
        getProtocol(profile.protocol).label,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(term)
    })
  }, [profiles, query])

  const favorites = filtered.filter((profile) => profile.favorite)
  const groups = useMemo(() => {
    const map = new Map<string, Profile[]>()
    for (const profile of filtered) {
      const folder = profile.folder || 'Sessions'
      map.set(folder, [...(map.get(folder) ?? []), profile])
    }
    return [...map.entries()].sort((a, b) => {
      if (a[0] === 'Sessions') return -1
      if (b[0] === 'Sessions') return 1
      return a[0].localeCompare(b[0])
    })
  }, [filtered])

  const totalConnected = tabs.filter((tab) => tab.status === 'connected').length

  const toggleFolder = (folder: string) => {
    setClosedFolders((current) => {
      const next = new Set(current)
      if (next.has(folder)) next.delete(folder)
      else next.add(folder)
      return next
    })
  }

  return (
    <aside className={cn('sidebar', collapsed && 'sidebar--collapsed')}>
      <div className="sidebar__top">
        <Brand collapsed={collapsed} onClick={onHome} />
        <IconButton
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggle}
          className="sidebar__collapse"
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </IconButton>
      </div>

      <div className="sidebar__actions">
        <button className="new-connection" onClick={onNew} title="New connection (Ctrl+Shift+N)">
          <span className="new-connection__plus">
            <Plus size={16} strokeWidth={2.4} />
          </span>
          {!collapsed && (
            <>
              <span>New connection</span>
              <kbd>Ctrl ⇧ N</kbd>
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="sidebar__search">
          <Search size={14} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search connections…"
            aria-label="Search connections"
          />
          {query && <kbd>esc</kbd>}
        </div>
      )}

      <div className="sidebar__scroll">
        {!collapsed && favorites.length > 0 && !query && (
          <section className="session-group">
            <div className="session-group__header">
              <span className="session-group__label">
                <Star size={12} /> Pinned
              </span>
              <span className="session-group__count">{favorites.length}</span>
            </div>
            <div className="session-group__list">
              {favorites.map((profile) => (
                <ProfileRow
                  key={`fav-${profile.id}`}
                  profile={profile}
                  collapsed={false}
                  active={activeProfileId === profile.id}
                  openCount={sessionCounts.get(profile.id)?.count ?? 0}
                  connected={sessionCounts.get(profile.id)?.connected ?? false}
                  onOpen={() => onOpenProfile(profile)}
                  onEdit={() => onEditProfile(profile)}
                  onDelete={() => onDeleteProfile(profile)}
                  onFavorite={() => void setFavorite(profile.id, !profile.favorite)}
                />
              ))}
            </div>
          </section>
        )}

        {collapsed ? (
          <div className="sidebar__rail">
            {filtered.slice(0, 8).map((profile) => (
              <ProfileRow
                key={profile.id}
                profile={profile}
                collapsed
                active={activeProfileId === profile.id}
                openCount={sessionCounts.get(profile.id)?.count ?? 0}
                connected={sessionCounts.get(profile.id)?.connected ?? false}
                onOpen={() => onOpenProfile(profile)}
                onEdit={() => onEditProfile(profile)}
                onDelete={() => onDeleteProfile(profile)}
                onFavorite={() => void setFavorite(profile.id, !profile.favorite)}
              />
            ))}
            {filtered.length === 0 && (
              <div className="sidebar__rail-empty">
                <Plus size={16} />
              </div>
            )}
          </div>
        ) : (
          <>
            {query && (
              <section className="session-group">
                <div className="session-group__header">
                  <span className="session-group__label">Results</span>
                  <span className="session-group__count">{filtered.length}</span>
                </div>
                <div className="session-group__list">
                  {filtered.map((profile) => (
                    <ProfileRow
                      key={profile.id}
                      profile={profile}
                      collapsed={false}
                      active={activeProfileId === profile.id}
                      openCount={sessionCounts.get(profile.id)?.count ?? 0}
                      connected={sessionCounts.get(profile.id)?.connected ?? false}
                      onOpen={() => onOpenProfile(profile)}
                      onEdit={() => onEditProfile(profile)}
                      onDelete={() => onDeleteProfile(profile)}
                      onFavorite={() => void setFavorite(profile.id, !profile.favorite)}
                    />
                  ))}
                  {filtered.length === 0 && (
                    <div className="sidebar-empty-search">
                      <Search size={17} />
                      <span>No matches for “{query}”</span>
                    </div>
                  )}
                </div>
              </section>
            )}

            {!query &&
              groups.map(([folder, items]) => {
                const closed = closedFolders.has(folder)
                return (
                  <section className="session-group" key={folder}>
                    <button className="session-group__header" onClick={() => toggleFolder(folder)}>
                      <span className="session-group__label">
                        {closed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        {closed ? <FolderClosed size={14} /> : <FolderOpen size={14} />}
                        {folder}
                      </span>
                      <span className="session-group__count">{items.length}</span>
                    </button>
                    {!closed && (
                      <div className="session-group__list">
                        {items.map((profile) => (
                          <ProfileRow
                            key={profile.id}
                            profile={profile}
                            collapsed={false}
                            active={activeProfileId === profile.id}
                            openCount={sessionCounts.get(profile.id)?.count ?? 0}
                            connected={sessionCounts.get(profile.id)?.connected ?? false}
                            onOpen={() => onOpenProfile(profile)}
                            onEdit={() => onEditProfile(profile)}
                            onDelete={() => onDeleteProfile(profile)}
                            onFavorite={() => void setFavorite(profile.id, !profile.favorite)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                )
              })}

            {profiles.length === 0 && !query && (
              <div className="sidebar-empty">
                <div className="sidebar-empty__icon">
                  <Wifi size={22} />
                </div>
                <p>Your workspace is quiet.</p>
                <span>Create your first connection to get started.</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="sidebar__footer">
        {!collapsed && (
          <div className="sidebar__active-summary">
            <span className="sidebar__active-pulse" />
            <span>{totalConnected > 0 ? `${totalConnected} live session${totalConnected === 1 ? '' : 's'}` : 'Ready when you are'}</span>
          </div>
        )}
        <div className={cn('sidebar__utility', collapsed && 'sidebar__utility--collapsed')}>
          <button className="utility-btn" onClick={onSettings} title="Settings">
            <Settings2 size={17} />
            {!collapsed && <span>Settings</span>}
          </button>
          <button
            className="utility-btn utility-btn--ai"
            onClick={onAiAccess}
            title="AI access (MCP)"
          >
            <Bot size={17} />
            {!collapsed && <span>AI access</span>}
          </button>
          <button
            className="utility-btn utility-btn--theme"
            onClick={() => setUiTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            title={resolvedTheme === 'dark' ? 'Switch to light' : 'Switch to dark'}
          >
            {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
        {!collapsed && (
          <div className="sidebar__vault">
            <span className="sidebar__vault-icon">
              <ShieldCheck size={15} />
            </span>
            <span>
              <strong>Vault protected</strong>
              <small>Credentials stay in Windows</small>
            </span>
          </div>
        )}
        {collapsed && (
          <div className="sidebar__vault-rail" title="Credentials are stored in Windows Credential Manager">
            <ShieldCheck size={16} />
          </div>
        )}
      </div>
    </aside>
  )
}
