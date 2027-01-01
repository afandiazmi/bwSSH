import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  ClipboardPaste,
  Copy,
  Search,
  X,
  Radio,
} from 'lucide-react'
import type { SessionTab } from '../types'
import { api, isDesktop } from '../lib/api'
import { subscribeSessionData } from '../lib/sessionBus'
import { useAppStore } from '../store/appStore'
import { useSettings } from '../store/settingsStore'
import { useToasts } from '../store/toastStore'
import { getTheme, toXtermTheme } from '../lib/themes'
import { renderConnectionBanner } from '../lib/connectionBanner'
import { base64ToBytes, cn, textToBase64 } from '../lib/utils'
import { Button, IconButton, Modal } from './ui'

interface TerminalPaneProps {
  tab: SessionTab
  active: boolean
  searchOpen: boolean
  onSearchOpen: () => void
  onSearchClose: () => void
  onCwdChange?: (path: string) => void
}

export function TerminalPane({
  tab,
  active,
  searchOpen,
  onSearchOpen,
  onSearchClose,
  onCwdChange,
}: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const statusRef = useRef(tab.status)
  const activeRef = useRef(active)
  const cwdHandlerRef = useRef(onCwdChange)
  cwdHandlerRef.current = onCwdChange
  const settings = useSettings()
  const addToast = useToasts((state) => state.add)
  const [searchTerm, setSearchTerm] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [searchResult, setSearchResult] = useState<'found' | 'none' | null>(null)
  const [pasteDraft, setPasteDraft] = useState<string | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const bannerPrintedRef = useRef(false)
  const pendingOutputRef = useRef<string[]>([])
  const theme = getTheme(settings.themeId)

  statusRef.current = tab.status
  activeRef.current = active

  const sendInput = (text: string) => {
    if (!text) return
    if (!isDesktop) {
      terminalRef.current?.write(text.replace(/\r/g, '\r\n'))
      if (text.endsWith('\r')) {
        terminalRef.current?.write(
          '\x1b[38;2;199;162;255m╭─\x1b[0m \x1b[38;2;143;233;198mpreview\x1b[0m \x1b[38;2;120;109;136m~\x1b[0m\r\n\x1b[38;2;199;162;255m╰─\x1b[0m \x1b[38;2;108;181;255m$\x1b[0m ',
        )
      }
      return
    }
    if (statusRef.current !== 'connected') return
    const targets = useSettings.getState().broadcastInput
      ? useAppStore
          .getState()
          .tabs.filter((item) => item.capabilities.terminal && item.status === 'connected')
      : [tab]
    const encoded = textToBase64(text)
    for (const target of targets) {
      void api.write(target.id, encoded).catch((error) => {
        addToast({
          kind: 'error',
          title: 'Could not send input',
          message:
            error instanceof Error
              ? error.message
              : target.id === tab.id
                ? 'The session may have closed.'
                : `The session “${target.title}” may have closed.`,
        })
      })
    }
  }

  const fit = () => {
    const terminal = terminalRef.current
    const fitAddon = fitRef.current
    const container = containerRef.current
    if (!terminal || !fitAddon || !container) return
    if (container.clientWidth < 20 || container.clientHeight < 20) return
    try {
      fitAddon.fit()
      if (isDesktop && statusRef.current === 'connected') {
        void api.resize(tab.id, terminal.cols, terminal.rows)
      }
    } catch {
      // xterm throws while the container is mid-transition.
    }
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    bannerPrintedRef.current = false
    pendingOutputRef.current = []
    const terminal = new Terminal({
      cursorBlink: settings.cursorBlink,
      cursorStyle: settings.cursorStyle,
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      lineHeight: settings.lineHeight,
      scrollback: settings.scrollback,
      theme: toXtermTheme(theme),
      allowTransparency: false,
      convertEol: false,
      drawBoldTextInBrightColors: true,
      minimumContrastRatio: 1,
      rightClickSelectsWord: false,
      smoothScrollDuration: 90,
      scrollOnUserInput: true,
      macOptionIsMeta: true,
      windowsPty: undefined,
    })
    const fitAddon = new FitAddon()
    const searchAddon = new SearchAddon()
    terminal.loadAddon(fitAddon)
    terminal.loadAddon(searchAddon)
    terminal.loadAddon(
      new WebLinksAddon((event, uri) => {
        event.preventDefault()
        if (isDesktop) {
          void openUrl(uri).catch(() => {
            addToast({
              kind: 'error',
              title: 'Could not open link',
              message: uri,
            })
          })
        } else {
          window.open(uri, '_blank', 'noopener,noreferrer')
        }
      }),
    )
    terminal.open(container)
    terminalRef.current = terminal
    fitRef.current = fitAddon
    searchRef.current = searchAddon

    terminal.parser.registerOscHandler(7, (data) => {
      try {
        if (!data.startsWith('file://')) return false
        const url = new URL(data)
        const path = decodeURIComponent(url.pathname)
        if (path.startsWith('/')) cwdHandlerRef.current?.(path)
      } catch {
        // A malformed OSC 7 sequence should never disturb the shell.
      }
      return true
    })

    const unsubscribe = subscribeSessionData(tab.id, (chunk) => {
      if (tab.protocol === 'ssh' && !bannerPrintedRef.current) {
        pendingOutputRef.current.push(chunk)
        return
      }
      terminal.write(base64ToBytes(chunk))
    })

    terminal.onData((data) => {
      sendInput(data)
    })

    let selectionTimer = 0
    terminal.onSelectionChange(() => {
      window.clearTimeout(selectionTimer)
      if (!useSettings.getState().copyOnSelect) return
      selectionTimer = window.setTimeout(() => {
        if (terminal.hasSelection()) {
          void api.clipboardWriteText(terminal.getSelection()).catch(() => undefined)
        }
      }, 120)
    })

    const requestPaste = (text: string) => {
      const normalized = text.replace(/\r\n?/g, '\n')
      if (!normalized.includes('\n')) {
        terminal.paste(normalized)
        return
      }
      setPasteDraft(normalized)
    }

    const onPaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain')
      if (!text) return
      event.preventDefault()
      event.stopPropagation()
      requestPaste(text)
    }
    container.addEventListener('paste', onPaste, true)

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      void api
        .clipboardReadText()
        .then((text) => {
          if (text) requestPaste(text)
          terminal.focus()
        })
        .catch(() => undefined)
    }
    container.addEventListener('contextmenu', onContextMenu, true)

    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true
      const modifier = event.ctrlKey || event.metaKey
      if (modifier && event.shiftKey && event.code === 'KeyC') {
        if (terminal.hasSelection()) {
          void api.clipboardWriteText(terminal.getSelection()).catch(() => undefined)
        }
        return false
      }
      if (modifier && event.shiftKey && event.code === 'KeyV') {
        void api
          .clipboardReadText()
          .then((text) => {
            if (text) requestPaste(text)
          })
          .catch(() => undefined)
        return false
      }
      if (modifier && !event.shiftKey && event.code === 'KeyF') {
        event.preventDefault()
        onSearchOpen()
        return false
      }
      return true
    })

    const runFit = () => window.requestAnimationFrame(fit)
    const timer = window.setTimeout(runFit, 40)
    const lateTimer = window.setTimeout(runFit, 240)
    void document.fonts.ready.then(runFit)
    const observer = new ResizeObserver(runFit)
    observer.observe(container)

    if (!isDesktop && (tab.protocol === 'local' || tab.protocol === 'wsl')) {
      terminal.write(
        [
          '\r\n',
          '  \x1b[38;2;199;162;255m██\x1b[0m  \x1b[1;38;2;236;231;246mbwSSH\x1b[0m \x1b[38;2;120;109;136msecure workspace\x1b[0m\r\n',
          '  \x1b[38;2;199;162;255m▀▀\x1b[0m  \x1b[38;2;120;109;136mEvery connection. One calm workspace.\x1b[0m\r\n\r\n',
          '\x1b[38;2;143;233;198m✓\x1b[0m \x1b[38;2;236;231;246mLocal shell ready\x1b[0m \x1b[38;2;120;109;136m· this device\x1b[0m\r\n',
          '\x1b[38;2;120;109;136mWelcome to Northstar API — production cluster is healthy.\x1b[0m\r\n\r\n',
          '\x1b[38;2;199;162;255m╭─\x1b[0m \x1b[38;2;143;233;198m/srv/northstar\x1b[0m \x1b[38;2;120;109;136mgit:(main)\x1b[0m\r\n',
          '\x1b[38;2;199;162;255m╰─\x1b[0m \x1b[38;2;108;181;255m$\x1b[0m ',
        ].join(''),
      )
    }

    return () => {
      unsubscribe()
      pendingOutputRef.current = []
      window.clearTimeout(timer)
      window.clearTimeout(lateTimer)
      window.clearTimeout(selectionTimer)
      container.removeEventListener('paste', onPaste, true)
      container.removeEventListener('contextmenu', onContextMenu, true)
      observer.disconnect()
      terminal.dispose()
      terminalRef.current = null
      fitRef.current = null
      searchRef.current = null
    }
    // The terminal instance is intentionally created once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id])

  useEffect(() => {
    if (tab.protocol !== 'ssh' || bannerPrintedRef.current) return
    if (tab.status !== 'connected') return
    const terminal = terminalRef.current
    if (!terminal) return
    const banner = renderConnectionBanner(
      tab,
      terminal.cols,
      useAppStore.getState().appInfo?.version,
    )
    bannerPrintedRef.current = true
    terminal.write(banner)
    if (!isDesktop) {
      terminal.write(
        [
          '\x1b[38;2;120;109;136mWelcome to Northstar API — production cluster is healthy.\x1b[0m\r\n\r\n',
          '\x1b[38;2;199;162;255m╭─\x1b[0m \x1b[38;2;143;233;198m/srv/northstar\x1b[0m \x1b[38;2;120;109;136mgit:(main)\x1b[0m\r\n',
          '\x1b[38;2;199;162;255m╰─\x1b[0m \x1b[38;2;108;181;255m$\x1b[0m ',
        ].join(''),
      )
      return
    }
    for (const chunk of pendingOutputRef.current) {
      terminal.write(base64ToBytes(chunk))
    }
    pendingOutputRef.current = []
  }, [tab.id, tab.protocol, tab.status])

  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) return
    terminal.options.theme = toXtermTheme(theme)
    terminal.options.fontFamily = settings.fontFamily
    terminal.options.fontSize = settings.fontSize
    terminal.options.lineHeight = settings.lineHeight
    terminal.options.cursorStyle = settings.cursorStyle
    terminal.options.cursorBlink = settings.cursorBlink
    terminal.options.scrollback = settings.scrollback
    const timer = window.setTimeout(() => {
      const fitAddon = fitRef.current
      try {
        fitAddon?.fit()
      } catch {
        // Ignore transient layout errors.
      }
    }, 40)
    return () => window.clearTimeout(timer)
  }, [theme, settings])

  useEffect(() => {
    if (!active) return
    const timer = window.setTimeout(() => {
      fit()
      terminalRef.current?.focus()
    }, 40)
    return () => window.clearTimeout(timer)
  }, [active])

  useEffect(() => {
    if (!searchOpen) return
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [searchOpen])

  const previousStatus = useRef(tab.status)
  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) {
      previousStatus.current = tab.status
      return
    }
    if (previousStatus.current !== tab.status) {
      if (tab.status === 'connecting') {
        terminal.write(
          `\r\n\x1b[38;2;199;162;255m◈\x1b[0m \x1b[2m${tab.detail || 'Opening a secure channel…'}\x1b[0m\r\n`,
        )
      }
      if (tab.status === 'error') {
        terminal.write(
          `\r\n\x1b[38;2;255;122;144m✕ ${tab.error || 'Connection failed.'}\x1b[0m\r\n`,
        )
      }
      if (tab.status === 'closed') {
        terminal.write(
          '\r\n\x1b[38;2;120;109;136m[Session closed] Press R to reconnect.\x1b[0m\r\n',
        )
      }
      if (tab.status === 'disconnected') {
        terminal.write(
          '\r\n\x1b[38;2;241;196;120m[Disconnected] Press R to reconnect.\x1b[0m\r\n',
        )
      }
    }
    previousStatus.current = tab.status
  }, [tab.status, tab.error, tab.detail])

  const find = (direction: 'next' | 'previous') => {
    if (!searchTerm.trim() || !searchRef.current) return
    const options = { caseSensitive, incremental: false }
    const found =
      direction === 'next'
        ? searchRef.current.findNext(searchTerm, options)
        : searchRef.current.findPrevious(searchTerm, options)
    setSearchResult(found ? 'found' : 'none')
  }

  const closeSearch = () => {
    onSearchClose()
    setSearchResult(null)
    searchRef.current?.clearDecorations()
    terminalRef.current?.focus()
  }

  const pasteIntoTerminal = () => {
    if (pasteDraft === null) return
    const terminal = terminalRef.current
    if (!terminal) return
    terminal.paste(pasteDraft)
    terminal.focus()
    setPasteDraft(null)
  }

  const bracketedPaste = terminalRef.current?.modes.bracketedPasteMode ?? false
  const pasteLineCount = pasteDraft ? pasteDraft.split('\n').length : 0

  return (
    <div className={cn('terminal-pane', active && 'is-active')}>
      <div className="terminal-pane__screen" ref={containerRef} />
      {settings.broadcastInput && tab.status === 'connected' && (
        <span className="terminal-broadcast">
          <Radio size={11} /> Broadcasting to all terminals
        </span>
      )}
      {searchOpen && (
        <div className="terminal-search">
          <Search size={14} />
          <input
            ref={searchInputRef}
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value)
              setSearchResult(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                find(event.shiftKey ? 'previous' : 'next')
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                closeSearch()
              }
            }}
            placeholder="Find in terminal"
            aria-label="Find in terminal"
          />
          {searchResult === 'none' && <span className="terminal-search__empty">No match</span>}
          <button
            type="button"
            className={cn('terminal-search__toggle', caseSensitive && 'is-active')}
            title="Match case"
            onClick={() => setCaseSensitive((value) => !value)}
          >
            <CaseSensitive size={15} />
          </button>
          <IconButton label="Previous match" onClick={() => find('previous')}>
            <ArrowUp size={14} />
          </IconButton>
          <IconButton label="Next match" onClick={() => find('next')}>
            <ArrowDown size={14} />
          </IconButton>
          <IconButton label="Copy selection" onClick={() => {
            const selected = terminalRef.current?.getSelection()
            if (selected) void api.clipboardWriteText(selected).catch(() => undefined)
          }}>
            <Copy size={14} />
          </IconButton>
          <IconButton label="Close search" onClick={closeSearch}>
            <X size={14} />
          </IconButton>
        </div>
      )}

      <Modal
        open={pasteDraft !== null}
        onClose={() => setPasteDraft(null)}
        size="lg"
        title="Paste preview"
        description="Review or edit the text before inserting it. This does not press Enter."
        footer={
          <>
            <Button variant="ghost" onClick={() => setPasteDraft(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={pasteIntoTerminal}
              disabled={!pasteDraft}
            >
              <ClipboardPaste size={14} /> Paste into terminal
            </Button>
          </>
        }
      >
        <div className="paste-preview">
          <div className="paste-preview__meta">
            <span>
              {pasteLineCount} line{pasteLineCount === 1 ? '' : 's'}
            </span>
            <span>{pasteDraft?.length ?? 0} characters</span>
            <span className={bracketedPaste ? 'is-ok' : 'is-warn'}>
              {bracketedPaste ? 'Bracketed paste on' : 'Bracketed paste off'}
            </span>
          </div>
          <textarea
            className="paste-preview__text"
            value={pasteDraft ?? ''}
            onChange={(event) => setPasteDraft(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                event.preventDefault()
                pasteIntoTerminal()
              }
            }}
            spellCheck={false}
            aria-label="Paste preview"
          />
          {!bracketedPaste && (
            <p className="paste-preview__warning">
              This shell has not enabled bracketed paste. Newlines may be treated as Enter.
              Enable bracketed paste in the shell if you want to edit the block before running it.
            </p>
          )}
        </div>
      </Modal>
    </div>
  )
}
