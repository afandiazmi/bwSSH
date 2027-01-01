import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { classifyRemoteFile, type FileViewMode } from '../lib/fileKinds'

export interface EditorTab {
  id: string
  sessionId: string
  sessionTitle: string
  path: string
  name: string
  mode: FileViewMode
  mime?: string
  size?: number
  openedAt: number
}

interface EditorStore {
  tabs: EditorTab[]
  activeTabId: string | null
  openTab: (tab: Omit<EditorTab, 'id' | 'openedAt'>) => string
  closeTab: (id: string) => void
  setActive: (id: string) => void
  reset: () => void
}

export const useEditorStore = create<EditorStore>()(
  persist(
    (set, get) => ({
      tabs: [],
      activeTabId: null,

      openTab: (tab) => {
        const existing = get().tabs.find(
          (item) => item.sessionId === tab.sessionId && item.path === tab.path,
        )
        if (existing) {
          set({ activeTabId: existing.id })
          return existing.id
        }
        const created: EditorTab = {
          ...tab,
          id: crypto.randomUUID(),
          openedAt: Date.now(),
        }
        set((state) => ({
          tabs: [...state.tabs, created],
          activeTabId: created.id,
        }))
        return created.id
      },

      closeTab: (id) =>
        set((state) => {
          const index = state.tabs.findIndex((tab) => tab.id === id)
          if (index < 0) return state
          const tabs = state.tabs.filter((tab) => tab.id !== id)
          let activeTabId = state.activeTabId
          if (activeTabId === id) {
            activeTabId =
              tabs[Math.max(0, index - 1)]?.id ?? tabs[Math.min(index, tabs.length - 1)]?.id ?? null
          }
          return { tabs, activeTabId }
        }),

      setActive: (activeTabId) => set({ activeTabId }),

      reset: () => set({ tabs: [], activeTabId: null }),
    }),
    {
      name: 'bwssh-editor-tabs',
      version: 2,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as { tabs?: EditorTab[]; activeTabId?: string | null }
        if (version < 2 && Array.isArray(state.tabs)) {
          state.tabs = state.tabs.map((tab) => {
            const kind = classifyRemoteFile(tab.name)
            return { ...tab, mode: kind.mode, mime: kind.mime }
          })
        }
        return state
      },
    },
  ),
)
