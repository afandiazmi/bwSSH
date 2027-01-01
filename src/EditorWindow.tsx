import { useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import { FileCode2, FileQuestion, FileText, Image as ImageIcon, Music2, Video, X } from 'lucide-react'
import { BrandMark } from './components/Brand'
import { ContextMenuHost } from './components/ContextMenu'
import { RemoteEditorPane } from './components/RemoteEditorPane'
import { RemotePreviewPane, RemoteUnsupportedPane } from './components/RemotePreviewPane'
import { Button, Modal } from './components/ui'
import { useEditorStore } from './store/editorStore'
import { classifyRemoteFile } from './lib/fileKinds'
import { cn } from './lib/utils'

export function EditorWindow() {
  const tabs = useEditorStore((state) => state.tabs)
  const activeTabId = useEditorStore((state) => state.activeTabId)
  const setActive = useEditorStore((state) => state.setActive)
  const closeTab = useEditorStore((state) => state.closeTab)
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const [pendingTabClose, setPendingTabClose] = useState<string | null>(null)
  const [confirmWindowClose, setConfirmWindowClose] = useState(false)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0] ?? null
  const duplicateNames = new Set(
    tabs
      .map((tab) => tab.name)
      .filter((name, index, names) => names.indexOf(name) !== index),
  )
  const labelFor = (tab: (typeof tabs)[number]) => {
    if (!duplicateNames.has(tab.name)) return tab.name
    const parts = tab.path.split('/').filter(Boolean)
    const parent = parts.length > 1 ? parts[parts.length - 2] : '/'
    return parent === '/' ? `/${tab.name}` : `${parent}/${tab.name}`
  }

  useEffect(() => {
    if (!activeTabId && tabs[0]) setActive(tabs[0].id)
    if (activeTabId && tabs.length > 0 && !tabs.some((tab) => tab.id === activeTabId)) {
      setActive(tabs[0].id)
    }
  }, [activeTabId, tabs, setActive])

  const rehydrate = () => {
    void useEditorStore.persist.rehydrate()
  }

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let disposed = false
    void listen('editor://refresh', rehydrate).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'bwssh-editor-tabs') rehydrate()
    }
    const onFocus = () => rehydrate()
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', onFocus)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  useEffect(() => {
    const title = activeTab ? `${activeTab.name} — bwSSH Editor` : 'bwSSH Editor'
    void getCurrentWindow().setTitle(title).catch(() => undefined)
  }, [activeTab])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let disposed = false
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (Object.values(dirtyRef.current).some(Boolean)) {
          event.preventDefault()
          setConfirmWindowClose(true)
        }
      })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  const requestClose = (id: string) => {
    if (dirty[id]) {
      setPendingTabClose(id)
      return
    }
    closeTab(id)
    setDirty((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }

  const setTabDirty = (id: string, value: boolean) => {
    setDirty((current) =>
      current[id] === value ? current : { ...current, [id]: value },
    )
  }

  return (
    <div className="editor-window">
      <header className="editor-window__header">
        <div className="editor-window__brand">
          <BrandMark size={25} />
          <span>
            <strong>bwSSH</strong>
            <small>Editor</small>
          </span>
        </div>
        <div className="editor-window__tabs" role="tablist" aria-label="Open files">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={tab.id === activeTab?.id}
              className={cn('editor-tab', tab.id === activeTab?.id && 'is-active')}
              onClick={() => setActive(tab.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setActive(tab.id)
                }
              }}
              title={`${tab.sessionTitle} · ${tab.path}`}
            >
              <FileTabIcon tab={tab} />
              <span className="editor-tab__name">
                {labelFor(tab)}
                {dirty[tab.id] && <span className="editor-tab__dirty" />}
              </span>
              <button
                className="editor-tab__close"
                aria-label={`Close ${labelFor(tab)}`}
                onClick={(event) => {
                  event.stopPropagation()
                  requestClose(tab.id)
                }}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        <span className="editor-window__count">
          {tabs.length} file{tabs.length === 1 ? '' : 's'}
        </span>
      </header>

      <main className="editor-window__body">
        {tabs.length === 0 ? (
          <div className="editor-window__empty">
            <BrandMark size={54} glow />
            <h1>No file open</h1>
            <p>Open a text file from the SFTP browser and it will appear here in a tab.</p>
            <Button
              variant="secondary"
              onClick={() => void getCurrentWindow().close()}
            >
              Close editor
            </Button>
          </div>
        ) : (
          tabs.map((tab) => (
            <RemoteFilePane
              key={tab.id}
              tab={tab}
              active={tab.id === activeTab?.id}
              onDirtyChange={(value) => setTabDirty(tab.id, value)}
              onRequestClose={() => requestClose(tab.id)}
            />
          ))
        )}
      </main>

      <Modal
        open={Boolean(pendingTabClose)}
        onClose={() => setPendingTabClose(null)}
        size="sm"
        title="Discard unsaved changes?"
        description="This file has changes that have not been saved to the server."
        footer={
          <>
            <Button variant="ghost" onClick={() => setPendingTabClose(null)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!pendingTabClose) return
                closeTab(pendingTabClose)
                setDirty((current) => {
                  const next = { ...current }
                  delete next[pendingTabClose]
                  return next
                })
                setPendingTabClose(null)
              }}
            >
              Discard & close
            </Button>
          </>
        }
      >
        <p className="editor-window__confirm">
          Save first if you want to keep the current contents.
        </p>
      </Modal>

      <Modal
        open={confirmWindowClose}
        onClose={() => setConfirmWindowClose(false)}
        size="sm"
        title="Close the editor?"
        description="Some files still have unsaved changes."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmWindowClose(false)}>
              Keep editing
            </Button>
            <Button
              variant="danger"
              onClick={() => void getCurrentWindow().destroy()}
            >
              Discard all & close
            </Button>
          </>
        }
      >
        <p className="editor-window__confirm">
          Closing this window will discard every unsaved edit.
        </p>
      </Modal>
      <ContextMenuHost />
    </div>
  )
}

function FileTabIcon({ tab }: { tab: Parameters<typeof RemoteEditorPane>[0]['tab'] }) {
  const mode = tab.mode ?? classifyRemoteFile(tab.name).mode
  if (mode === 'image') return <ImageIcon size={14} />
  if (mode === 'pdf') return <FileText size={14} />
  if (mode === 'audio') return <Music2 size={14} />
  if (mode === 'video') return <Video size={14} />
  if (mode === 'unsupported') return <FileQuestion size={14} />
  return <FileCode2 size={14} />
}

function RemoteFilePane({  tab,
  active,
  onDirtyChange,
  onRequestClose,
}: {
  tab: Parameters<typeof RemoteEditorPane>[0]['tab']
  active: boolean
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
}) {
  const mode = tab.mode ?? classifyRemoteFile(tab.name).mode
  if (mode === 'unsupported') {
    return (
      <RemoteUnsupportedPane
        tab={tab}
        active={active}
        onRequestClose={onRequestClose}
      />
    )
  }
  if (mode !== 'text') {
    return (
      <RemotePreviewPane tab={tab} active={active} onRequestClose={onRequestClose} />
    )
  }
  return (
    <RemoteEditorPane
      tab={tab}
      active={active}
      onDirtyChange={onDirtyChange}
      onRequestClose={onRequestClose}
    />
  )
}
