import { create } from 'zustand'
import type {
  AppInfo,
  ConnectOptions,
  Profile,
  SessionCapabilities,
  SessionDescriptor,
  SessionStateEvent,
  SessionStatsEvent,
  SessionTab,
  TabStatus,
} from '../types'
import { api, isDesktop, normalizeError } from '../lib/api'
import { clearSessionBuffer } from '../lib/sessionBus'

interface OpenProfileOptions extends ConnectOptions {
  replaceTabId?: string
}

interface AppStore {
  profiles: Profile[]
  appInfo: AppInfo | null
  tabs: SessionTab[]
  activeTabId: string | null
  splitTabId: string | null
  splitOrientation: 'row' | 'column'
  loading: boolean
  initialized: boolean
  initError: string | null
  init: () => Promise<void>
  refreshProfiles: () => Promise<void>
  refreshInfo: () => Promise<void>
  openProfile: (profile: Profile, options?: OpenProfileOptions) => Promise<string>
  retryConnection: (
    tab: SessionTab,
    options: OpenProfileOptions,
  ) => Promise<string>
  handleSessionState: (event: SessionStateEvent) => void
  handleSessionStats: (event: SessionStatsEvent) => void
  closeTab: (tabId: string) => Promise<void>
  detachTab: (tabId: string) => void
  closeTabsForProfile: (profileId: string) => Promise<void>
  setActiveTab: (tabId: string | null) => void
  focusTab: (tabId: string) => void
  setSplit: (tabId: string, orientation?: 'row' | 'column') => void
  clearSplit: () => void
  cycleTab: (direction: 1 | -1) => void
  setFavorite: (profileId: string, favorite: boolean) => Promise<void>
  upsertLocalProfile: (profile: Profile) => void
  removeLocalProfile: (profileId: string) => void
}

function capabilitiesFor(protocol: string): SessionCapabilities {
  return {
    terminal: ['ssh', 'telnet', 'serial', 'local', 'wsl'].includes(protocol),
    files: ['ssh', 'sftp'].includes(protocol),
    external: ['rdp', 'vnc', 'browser', 'file'].includes(protocol),
    secure: ['ssh', 'sftp', 'rdp'].includes(protocol),
  }
}

function tabFromDescriptor(
  descriptor: SessionDescriptor,
  profile: Profile,
  existing?: SessionTab,
): SessionTab {
  return {
    id: descriptor.sessionId,
    profile,
    title: descriptor.title,
    subtitle: descriptor.subtitle,
    protocol: descriptor.protocol,
    status: existing?.status === 'connected' ? 'connected' : 'connecting',
    detail: existing?.detail ?? 'Opening a secure channel…',
    error: undefined,
    errorCode: undefined,
    hostKey: undefined,
    capabilities: descriptor.capabilities,
    demo: existing?.demo ?? !isDesktop,
    createdAt: existing?.createdAt ?? Date.now(),
  }
}

export const useAppStore = create<AppStore>((set, get) => ({
  profiles: [],
  appInfo: null,
  tabs: [],
  activeTabId: null,
  splitTabId: null,
  splitOrientation: 'row',
  loading: true,
  initialized: false,
  initError: null,

  init: async () => {
    if (get().initialized) return
    if (get().loading && get().profiles.length > 0) return
    set({ loading: true, initError: null })
    try {
      const [profiles, appInfo] = await Promise.all([api.listProfiles(), api.appInfo()])
      set({
        profiles,
        appInfo,
        loading: false,
        initialized: true,
      })
    } catch (error) {
      set({
        loading: false,
        initialized: false,
        initError: normalizeError(error).message,
      })
    }
  },

  refreshProfiles: async () => {
    try {
      const profiles = await api.listProfiles()
      set({ profiles })
      const appInfo = await api.appInfo()
      set({ appInfo })
    } catch {
      // A refresh must never interrupt an open terminal.
    }
  },

  refreshInfo: async () => {
    try {
      const appInfo = await api.appInfo()
      set({ appInfo })
    } catch {
      // Non-critical.
    }
  },

  openProfile: async (profile, options = {}) => {
    const state = get()
    if (options.replaceTabId) {
      const old = state.tabs.find((tab) => tab.id === options.replaceTabId)
      if (old) await get().closeTab(old.id)
    }
    const sessionId = crypto.randomUUID()
    const tab: SessionTab = {
      id: sessionId,
      profile,
      title: profile.name,
      subtitle: profile.host || profile.name,
      protocol: profile.protocol,
      status: 'connecting',
      detail: 'Opening a secure channel…',
      capabilities: capabilitiesFor(profile.protocol),
      demo: !isDesktop,
      createdAt: Date.now(),
    }
    set((current) => ({
      tabs: [...current.tabs, tab],
      activeTabId: sessionId,
    }))

    try {
      const descriptor = await api.openSession(profile.id, options, sessionId)
      set((current) => ({
        tabs: current.tabs.map((item) => {
          if (item.id !== sessionId) return item
          const next = tabFromDescriptor(descriptor, profile, item)
          return {
            ...next,
            status: item.status === 'error' ? item.status : next.status,
            error: item.error,
            errorCode: item.errorCode,
            hostKey: item.hostKey,
          }
        }),
      }))
      void get().refreshProfiles()
      if (!isDesktop) {
        window.setTimeout(() => {
          get().handleSessionState({
            sessionId,
            status: 'connected',
            detail: 'Preview session',
          })
          if (profile.protocol === 'ssh' || profile.protocol === 'sftp') {
            get().handleSessionStats({
              sessionId,
              stats: {
                hostname:
                  profile.id === 'demo-prod'
                    ? 'northstar-api-01'
                    : profile.id === 'demo-design'
                      ? 'files-northstar'
                      : 'edge-01',
                username: profile.username ?? 'deploy',
                userCount: 2,
                uptimeSeconds: 17 * 3600 + 42 * 60,
                cpuPercent: 27,
                memoryUsed: 2.31 * 1024 ** 3,
                memoryTotal: 7.71 * 1024 ** 3,
                diskUsed: 16.4 * 1024 ** 3,
                diskTotal: 80 * 1024 ** 3,
                rxBytesPerSec: 268_000,
                txBytesPerSec: 296_000,
                collectedAt: Math.floor(Date.now() / 1000),
              },
            })
          }
        }, 500)
      }
    } catch (error) {
      const parsed = normalizeError(error)
      set((current) => ({
        tabs: current.tabs.map((item) =>
          item.id === sessionId
            ? {
                ...item,
                status: 'error',
                error: parsed.message,
                errorCode: parsed.code,
                hostKey: parsed.hostKey as SessionTab['hostKey'],
              }
            : item,
        ),
      }))
    }

    return sessionId
  },

  retryConnection: async (tab, options) => {
    await get().closeTab(tab.id)
    return get().openProfile(tab.profile, options)
  },

  handleSessionState: (event) => {
    set((current) => ({
      tabs: current.tabs.map((tab) => {
        if (tab.id !== event.sessionId) return tab
        const mapping: Record<string, TabStatus> = {
          connecting: 'connecting',
          authenticating: 'connecting',
          'opening-shell': 'connecting',
          connected: 'connected',
          external: 'external',
          error: 'error',
          closed: 'closed',
          disconnected: 'disconnected',
        }
        const status = mapping[event.status] ?? tab.status
        return {
          ...tab,
          status,
          detail:
            event.detail ??
            (event.status === 'connected'
              ? 'Connected'
              : event.status === 'authenticating'
                ? 'Credentials accepted'
                : event.status === 'opening-shell'
                  ? 'Starting your shell…'
                  : event.status === 'external'
                    ? event.message ?? tab.detail
                    : tab.detail),
          error: status === 'error' ? event.message ?? 'Connection failed.' : undefined,
          errorCode: status === 'error' ? event.code ?? undefined : undefined,
          hostKey: status === 'error' ? event.hostKey ?? undefined : undefined,
        }
      }),
    }))
  },

  handleSessionStats: (event) => {
    set((current) => ({
      tabs: current.tabs.map((tab) =>
        tab.id === event.sessionId
          ? {
              ...tab,
              stats: event.stats ?? tab.stats,
              statsError: event.stats ? undefined : event.error ?? tab.statsError,
            }
          : tab,
      ),
    }))
  },

  closeTab: async (tabId) => {
    const state = get()
    const index = state.tabs.findIndex((tab) => tab.id === tabId)
    if (index === -1) return
    const nextTabs = state.tabs.filter((tab) => tab.id !== tabId)
    let activeTabId = state.activeTabId
    let splitTabId = state.splitTabId
    if (splitTabId === tabId) splitTabId = null
    if (state.activeTabId === tabId) {
      if (splitTabId) {
        activeTabId = splitTabId
        splitTabId = null
      } else {
        const candidate = nextTabs[Math.max(0, index - 1)] ?? nextTabs[index] ?? null
        activeTabId = candidate?.id ?? null
      }
    }
    set({ tabs: nextTabs, activeTabId, splitTabId })
    clearSessionBuffer(tabId)
    try {
      await api.closeSession(tabId)
    } catch {
      // The local view is already closed.
    }
  },

  detachTab: (tabId) => {
    const state = get()
    const index = state.tabs.findIndex((tab) => tab.id === tabId)
    if (index === -1) return
    const nextTabs = state.tabs.filter((tab) => tab.id !== tabId)
    let activeTabId = state.activeTabId
    let splitTabId = state.splitTabId
    if (splitTabId === tabId) splitTabId = null
    if (activeTabId === tabId) {
      activeTabId = splitTabId ?? nextTabs[Math.max(0, index - 1)]?.id ?? null
      splitTabId = null
    }
    set({ tabs: nextTabs, activeTabId, splitTabId })
    clearSessionBuffer(tabId)
  },

  closeTabsForProfile: async (profileId) => {
    const tabs = get().tabs.filter((tab) => tab.profile.id === profileId)
    for (const tab of tabs) {
      await get().closeTab(tab.id)
    }
  },

  setActiveTab: (activeTabId) =>
    set(activeTabId === null ? { activeTabId, splitTabId: null } : { activeTabId }),

  focusTab: (tabId) => {
    const { activeTabId, splitTabId } = get()
    if (tabId === splitTabId) {
      set({ activeTabId: tabId, splitTabId: activeTabId })
      return
    }
    set({ activeTabId: tabId })
  },

  setSplit: (tabId, orientation = 'row') => {
    const { activeTabId } = get()
    if (!activeTabId || tabId === activeTabId) return
    set({ splitTabId: tabId, splitOrientation: orientation })
  },

  clearSplit: () => set({ splitTabId: null }),

  cycleTab: (direction) => {
    const { tabs, activeTabId } = get()
    if (tabs.length === 0) return
    const index = tabs.findIndex((tab) => tab.id === activeTabId)
    const next = (index + direction + tabs.length) % tabs.length
    set({ activeTabId: tabs[next].id })
  },

  setFavorite: async (profileId, favorite) => {
    set((state) => ({
      profiles: state.profiles.map((profile) =>
        profile.id === profileId ? { ...profile, favorite } : profile,
      ),
    }))
    try {
      await api.toggleFavorite(profileId, favorite)
    } catch {
      set((state) => ({
        profiles: state.profiles.map((profile) =>
          profile.id === profileId ? { ...profile, favorite: !favorite } : profile,
        ),
      }))
    }
  },

  upsertLocalProfile: (profile) => {
    set((state) => {
      const exists = state.profiles.some((item) => item.id === profile.id)
      return {
        profiles: exists
          ? state.profiles.map((item) => (item.id === profile.id ? profile : item))
          : [profile, ...state.profiles],
      }
    })
  },

  removeLocalProfile: (profileId) => {
    set((state) => ({
      profiles: state.profiles.filter((profile) => profile.id !== profileId),
    }))
  },
}))

export const useActiveTab = () =>
  useAppStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId) ?? null)
