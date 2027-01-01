import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CursorStyle, TerminalPreferences, UiTheme } from '../types'

const DEFAULTS: TerminalPreferences = {
  themeId: 'bitwise-dusk',
  fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', monospace",
  fontSize: 13.5,
  lineHeight: 1.35,
  cursorStyle: 'bar',
  cursorBlink: true,
  scrollback: 8000,
  copyOnSelect: true,
  bell: false,
  followTerminalCwd: false,
  broadcastInput: false,
  restoreTabs: false,
  uiFontScale: 1.15,
  uiTheme: 'light',
}

interface SettingsStore extends TerminalPreferences {
  update: (patch: Partial<TerminalPreferences>) => void
  setUiTheme: (theme: UiTheme) => void
  setCursor: (style: CursorStyle) => void
  resetTerminal: () => void
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      update: (patch) => set(patch),
      setUiTheme: (uiTheme) => set({ uiTheme }),
      setCursor: (cursorStyle) => set({ cursorStyle }),
      resetTerminal: () =>
        set({
          themeId: DEFAULTS.themeId,
          fontFamily: DEFAULTS.fontFamily,
          fontSize: DEFAULTS.fontSize,
          lineHeight: DEFAULTS.lineHeight,
          cursorStyle: DEFAULTS.cursorStyle,
          cursorBlink: DEFAULTS.cursorBlink,
          scrollback: DEFAULTS.scrollback,
          copyOnSelect: DEFAULTS.copyOnSelect,
          bell: DEFAULTS.bell,
          followTerminalCwd: DEFAULTS.followTerminalCwd,
          broadcastInput: DEFAULTS.broadcastInput,
        }),
    }),
    {
      name: 'bwssh-preferences',
      version: 5,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<TerminalPreferences>
        if (version < 2) state.copyOnSelect = true
        if (version < 3) {
          state.followTerminalCwd = false
          state.broadcastInput = false
          state.restoreTabs = true
        }
        if (version < 4) state.uiFontScale = 1.15
        if (version < 5) state.restoreTabs = false
        return state
      },
      partialize: (state) => ({
        themeId: state.themeId,
        fontFamily: state.fontFamily,
        fontSize: state.fontSize,
        lineHeight: state.lineHeight,
        cursorStyle: state.cursorStyle,
        cursorBlink: state.cursorBlink,
        scrollback: state.scrollback,
        copyOnSelect: state.copyOnSelect,
        bell: state.bell,
        followTerminalCwd: state.followTerminalCwd,
        broadcastInput: state.broadcastInput,
        restoreTabs: state.restoreTabs,
        uiFontScale: state.uiFontScale,
        uiTheme: state.uiTheme,
      }),
    },
  ),
)
