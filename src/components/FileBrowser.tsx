import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { listen } from '@tauri-apps/api/event'
import {
  AlertCircle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileCode2,
  FileImage,
  FilePenLine,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Fingerprint,
  Home,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  SquareTerminal,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import type {
  DirectoryListing,
  FileEntry,
  RemoteFileContent,
  SessionTab,
  UploadSkipCandidate,
} from '../types'
import { api, isDesktop, normalizeError } from '../lib/api'
import { useToasts } from '../store/toastStore'
import { useTransferStore } from '../store/transferStore'
import { useEditorStore } from '../store/editorStore'
import { openContextMenu } from '../store/contextMenuStore'
import { ensureEditorWindow } from '../lib/editorWindow'
import { classifyRemoteFile, isPreviewOnly } from '../lib/fileKinds'
import { cn, fileKindLabel, formatBytes, isEditableTarget } from '../lib/utils'
import { Button, IconButton, Modal } from './ui'
import { FileEditor } from './FileEditor'
import { ChecksumDialog } from './ChecksumDialog'

interface FileBrowserProps {
  tab: SessionTab
  compact?: boolean
  onClose?: () => void
  initialPath?: string | null
  followPath?: string | null
  pendingUploads: string[]
  onPendingConsumed: () => void
  onPathChange?: (path: string) => void
  onOpenTerminalHere?: (path: string) => void
}

type ActionDialog =
  | { type: 'mkdir' }
  | { type: 'rename'; entry: FileEntry }
  | { type: 'delete'; entries: FileEntry[] }
  | { type: 'chmod'; entry: FileEntry }
  | null

type SortColumn = 'name' | 'size' | 'modified' | 'owner' | 'group' | 'access'
type SortState = { column: SortColumn; direction: 'asc' | 'desc' }

const SORT_STORAGE_KEY = 'bwssh-sftp-sort'

function readStoredSort(): SortState {
  try {
    const raw = window.localStorage.getItem(SORT_STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<SortState>) : null
    if (
      parsed &&
      ['name', 'size', 'modified', 'owner', 'group', 'access'].includes(parsed.column ?? '') &&
      ['asc', 'desc'].includes(parsed.direction ?? '')
    ) {
      return parsed as SortState
    }
  } catch {
    // Fall through to the default.
  }
  return { column: 'name', direction: 'asc' }
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer = 0
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
}

function EntryIcon({ entry }: { entry: FileEntry }) {
  if (entry.kind === 'dir') return <Folder size={16} />
  const ext = entry.name.split('.').pop()?.toLowerCase() ?? ''
  if (['zip', 'tar', 'gz', '7z', 'rar', 'bz2', 'xz'].includes(ext)) {
    return <FileArchive size={16} />
  }
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'avif'].includes(ext)) {
    return <FileImage size={16} />
  }
  if (
    ['js', 'ts', 'tsx', 'jsx', 'rs', 'go', 'py', 'sh', 'ps1', 'css', 'html', 'json', 'toml'].includes(
      ext,
    )
  ) {
    return <FileCode2 size={16} />
  }
  if (['txt', 'md', 'log', 'conf', 'yml', 'yaml', 'env'].includes(ext)) {
    return <FileText size={16} />
  }
  return <File size={16} />
}

function modeToOctal(mode?: string | null): string {
  const permissions = (mode ?? '').slice(-9)
  if (!/^[rwx-]{9}$/.test(permissions)) return '644'
  let value = ''
  for (let index = 0; index < 9; index += 3) {
    const bits =
      (permissions[index] === 'r' ? 4 : 0) +
      (permissions[index + 1] === 'w' ? 2 : 0) +
      (permissions[index + 2] === 'x' ? 1 : 0)
    value += String(bits)
  }
  return value
}

function accessLabel(entry: FileEntry): string {
  const permissions = (entry.mode ?? '').slice(-9)
  if (!/^[rwx-]{9}$/.test(permissions)) return '—'
  const type = entry.kind === 'dir' ? 'd' : entry.kind === 'symlink' ? 'l' : '-'
  return `${type}${permissions}`
}

function accessTitle(entry: FileEntry): string {
  const permissions = (entry.mode ?? '').slice(-9)
  if (!/^[rwx-]{9}$/.test(permissions)) return 'Permissions are unavailable'
  return `${accessLabel(entry)} · octal ${modeToOctal(entry.mode)}`
}

function modifiedLabel(seconds?: number | null): string {
  if (!seconds) return '—'
  const date = new Date(seconds * 1000)
  const day = String(date.getDate()).padStart(2, '0')
  const month = date.toLocaleString(undefined, { month: 'short' })
  const time = date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return date.getFullYear() === new Date().getFullYear()
    ? `${day} ${month} ${time}`
    : `${day} ${month} ${date.getFullYear()}`
}

function modifiedTitle(seconds?: number | null): string {
  return seconds ? new Date(seconds * 1000).toLocaleString() : 'Not available'
}

function localItemName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function SortHeader({
  column,
  label,
  title,
  sort,
  onToggle,
  end,
}: {
  column: SortColumn
  label: string
  title?: string
  sort: SortState
  onToggle: (column: SortColumn) => void
  end?: boolean
}) {
  const active = sort.column === column
  return (
    <button
      type="button"
      className={cn('file-sort', end && 'file-sort--end', active && 'is-active')}
      onClick={() => onToggle(column)}
      title={title ?? `Sort by ${label.toLowerCase()}`}
      aria-label={`Sort by ${label.toLowerCase()} ${
        active && sort.direction === 'asc' ? 'descending' : 'ascending'
      }`}
    >
      {label}
      {active && (sort.direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  )
}

function openActionLabel(name: string): string {
  const kind = classifyRemoteFile(name)
  if (kind.mode === 'text') return 'Edit file'
  if (kind.mode === 'image') return 'Preview image'
  if (kind.mode === 'pdf') return 'Preview PDF'
  if (kind.mode === 'audio') return 'Preview audio'
  if (kind.mode === 'video') return 'Preview video'
  return 'File details'
}

function shortOpenLabel(name: string): string {
  const kind = classifyRemoteFile(name)
  if (kind.mode === 'text') return 'Edit'
  if (kind.mode === 'unsupported') return 'Details'
  return 'Preview'
}

function rowHintFor(name: string, isDir: boolean): string {
  if (isDir) return 'Double-click to open · Right-click for options'
  const kind = classifyRemoteFile(name)
  if (kind.mode === 'unsupported') {
    return 'Double-click for file details · Right-click for options'
  }
  if (kind.mode !== 'text') return 'Double-click to preview · Right-click for options'
  return 'Double-click to edit · Right-click to download'
}

export function FileBrowser({
  tab,
  compact = true,
  onClose,
  initialPath,
  followPath,
  pendingUploads,
  onPendingConsumed,
  onPathChange,
  onOpenTerminalHere,
}: FileBrowserProps) {
  const [listing, setListing] = useState<DirectoryListing | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sort, setSort] = useState<SortState>(readStoredSort)
  const [dialog, setDialog] = useState<ActionDialog>(null)
  const [nameValue, setNameValue] = useState('')
  const [modeValue, setModeValue] = useState('644')
  const [actionBusy, setActionBusy] = useState(false)
  const [filter, setFilter] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [editor, setEditor] = useState<RemoteFileContent | null>(null)
  const [checksumEntry, setChecksumEntry] = useState<FileEntry | null>(null)
  const [openingFile, setOpeningFile] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<{
    entry: FileEntry
    x: number
    y: number
  } | null>(null)
  const [uploadConflict, setUploadConflict] = useState<{
    paths: string[]
    remoteDir: string
    names: string[]
    exclude: string[]
  } | null>(null)
  const [uploadSkip, setUploadSkip] = useState<{
    paths: string[]
    remoteDir: string
    candidates: UploadSkipCandidate[]
    selected: string[]
  } | null>(null)
  const pendingRef = useRef<string[]>([])
  const loadSeq = useRef(0)
  const mountedAt = useRef(Date.now())
  const seenUploads = useRef(new Set<string>())
  const addToast = useToasts((state) => state.add)
  const addJobs = useTransferStore((state) => state.addJobs)
  const jobs = useTransferStore((state) => state.jobs)

  const load = async (path: string | null, quiet = false) => {
    if (!tab.capabilities.files) return
    const seq = ++loadSeq.current
    if (!quiet) setLoading(true)
    setError(null)
    try {
      const result = await withTimeout(
        api.sftpList(tab.id, path, showHidden),
        20_000,
        'The server took too long to list this folder. Check the connection and try again.',
      )
      if (seq !== loadSeq.current) return
      setListing(result)
      onPathChange?.(result.path)
      setSelected(new Set())
    } catch (loadError) {
      if (seq !== loadSeq.current) return
      const parsed = normalizeError(loadError)
      setError(parsed.message)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (tab.status !== 'connected') {
      setLoading(true)
      if (tab.status === 'error') {
        setError(tab.error || 'This session could not connect.')
        setLoading(false)
      }
      return
    }
    void load(initialPath ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.status, showHidden])

  useEffect(() => {
    if (!followPath || tab.status !== 'connected' || !followPath.startsWith('/')) return
    if (listing?.path === followPath) return
    setFilter('')
    setSelected(new Set())
    void load(followPath)
    // Follow changes come from the shell, not from the browser itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followPath, tab.id, tab.status])

  useEffect(() => {
    if (!pendingUploads.length) return
    if (!listing?.path) {
      pendingRef.current = pendingUploads
      onPendingConsumed()
      return
    }
    const paths = pendingRef.current.length ? pendingRef.current : pendingUploads
    pendingRef.current = []
    onPendingConsumed()
    void requestUploads(paths, listing.path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingUploads, listing?.path])

  useEffect(() => {
    if (pendingRef.current.length && listing?.path) {
      const paths = pendingRef.current
      pendingRef.current = []
      void requestUploads(paths, listing.path)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing?.path])

  useEffect(() => {
    const currentPath = listing?.path
    if (!currentPath) return
    let refresh = false
    for (const job of jobs) {
      if (
        job.direction !== 'upload' ||
        job.status !== 'done' ||
        job.sessionId !== tab.id ||
        seenUploads.current.has(job.id)
      ) {
        continue
      }
      if ((job.finishedAt ?? 0) < mountedAt.current) {
        seenUploads.current.add(job.id)
        continue
      }
      seenUploads.current.add(job.id)
      if (job.remoteDir === currentPath) refresh = true
    }
    if (refresh) void load(currentPath, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, listing?.path, tab.id])

  useEffect(() => {
    if (!isDesktop) return
    let unlisten: (() => void) | undefined
    void listen<{ sessionId: string; path: string }>('editor://saved', (event) => {
      if (event.payload.sessionId === tab.id) {
        void load(listing?.path ?? null, true)
      }
    })
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => undefined)
    return () => unlisten?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, listing?.path])

  useEffect(() => {
    if (!menuOpen) return
    const close = () => setMenuOpen(false)
    window.setTimeout(() => document.addEventListener('click', close), 0)
    return () => document.removeEventListener('click', close)
  }, [menuOpen])

  useEffect(() => {
    if (!contextMenu) return
    const close = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('.file-context-menu')) return
      setContextMenu(null)
    }
    const closeNonPointer = () => setContextMenu(null)
    window.setTimeout(() => {
      document.addEventListener('pointerdown', close)
      window.addEventListener('blur', closeNonPointer)
      window.addEventListener('resize', closeNonPointer)
    }, 0)
    return () => {
      document.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', closeNonPointer)
      window.removeEventListener('resize', closeNonPointer)
    }
  }, [contextMenu])

  useEffect(() => {
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sort))
    } catch {
      // Sorting still works for this session if storage is unavailable.
    }
  }, [sort])

  const toggleSort = (column: SortColumn) => {
    setSort((current) =>
      current.column === column
        ? { column, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { column, direction: 'asc' },
    )
  }

  const filteredEntries = useMemo(() => {
    if (!listing) return []
    const term = filter.trim().toLowerCase()
    const entries = term
      ? listing.entries.filter((entry) => entry.name.toLowerCase().includes(term))
      : [...listing.entries]
    entries.sort((a, b) => {
      const aDir = a.kind === 'dir' ? 0 : 1
      const bDir = b.kind === 'dir' ? 0 : 1
      if (aDir !== bDir) return aDir - bDir
      let comparison = 0
      if (sort.column === 'name') {
        comparison = a.name.localeCompare(b.name, undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      } else if (sort.column === 'size') {
        comparison = a.size - b.size
      } else if (sort.column === 'modified') {
        comparison = (a.modified ?? 0) - (b.modified ?? 0)
      } else if (sort.column === 'owner') {
        comparison = (a.owner ?? '').localeCompare(b.owner ?? '', undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      } else if (sort.column === 'group') {
        comparison = (a.group ?? '').localeCompare(b.group ?? '', undefined, {
          numeric: true,
          sensitivity: 'base',
        })
      } else {
        comparison = accessLabel(a).localeCompare(accessLabel(b))
      }
      if (comparison === 0) comparison = a.name.localeCompare(b.name)
      return sort.direction === 'asc' ? comparison : -comparison
    })
    return entries
  }, [listing, filter, sort])

  const queueUploads = (
    localPaths: string[],
    remoteDir: string,
    overwrite = false,
    exclude: string[] = [],
  ) => {
    if (!localPaths.length) return
    addJobs(
      localPaths.map((path) => ({
        sessionId: tab.id,
        sessionTitle: tab.title,
        direction: 'upload' as const,
        localPaths: [path],
        remoteDir,
        overwrite,
        exclude,
      })),
    )
    addToast({
      kind: 'info',
      title:
        localPaths.length === 1
          ? 'Added to transfer queue'
          : `${localPaths.length} uploads queued`,
      message: remoteDir,
    })
  }

  const proceedUploads = (
    localPaths: string[],
    remoteDir: string,
    exclude: string[],
  ) => {
    const existing = new Set((listing?.entries ?? []).map((entry) => entry.name))
    const names = [
      ...new Set(
        localPaths
          .map(localItemName)
          .filter((name) => existing.has(name)),
      ),
    ]
    if (names.length > 0) {
      setUploadConflict({ paths: localPaths, remoteDir, names, exclude })
      return
    }
    queueUploads(localPaths, remoteDir, false, exclude)
  }

  const requestUploads = async (localPaths: string[], remoteDir: string) => {
    if (!localPaths.length) return
    let candidates: UploadSkipCandidate[] = []
    let inspectToastId: string | null = null
    const inspectTimer = window.setTimeout(() => {
      inspectToastId = addToast({
        kind: 'info',
        title: 'Checking folder…',
        message: 'Looking for generated or dependency folders.',
      })
    }, 350)
    try {
      const inspection = await api.inspectUploadPaths(localPaths)
      candidates = inspection.candidates
    } catch {
      candidates = []
    } finally {
      window.clearTimeout(inspectTimer)
      if (inspectToastId) useToasts.getState().dismiss(inspectToastId)
    }
    if (candidates.length > 0) {
      setUploadSkip({
        paths: localPaths,
        remoteDir,
        candidates,
        selected: candidates.map((candidate) => candidate.path),
      })
      return
    }
    proceedUploads(localPaths, remoteDir, [])
  }

  const toggleUploadSkip = (path: string) => {
    setUploadSkip((current) => {
      if (!current) return current
      const selected = current.selected.includes(path)
        ? current.selected.filter((item) => item !== path)
        : [...current.selected, path]
      return { ...current, selected }
    })
  }

  const chooseAndUpload = async () => {
    if (!isDesktop) {
      void requestUploads(['C:\\Users\\demo\\Desktop\\mockup-final.fig'], listing?.path ?? '.')
      return
    }
    const selectedPaths = await openDialog({
      multiple: true,
      directory: false,
      title: 'Upload to remote folder',
    })
    if (!selectedPaths) return
    const paths = Array.isArray(selectedPaths) ? selectedPaths : [selectedPaths]
    void requestUploads(paths, listing?.path ?? '.')
  }

  const chooseAndUploadFolder = async () => {
    if (!isDesktop) {
      void requestUploads(['C:\\Users\\demo\\Desktop\\assets'], listing?.path ?? '.')
      return
    }
    const selected = await openDialog({
      multiple: false,
      directory: true,
      title: 'Upload a folder to the remote side',
    })
    if (!selected || Array.isArray(selected)) return
    void requestUploads([selected], listing?.path ?? '.')
  }

  const selectOnly = (entry: FileEntry) => setSelected(new Set([entry.path]))

  const toggleSelected = (path: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const toggleAll = () => {
    if (selected.size === filteredEntries.length) {
      setSelected(new Set())
    } else {
      setSelected(new Set(filteredEntries.map((entry) => entry.path)))
    }
  }

  const openEditor = async (entry: FileEntry) => {
    if (entry.kind === 'dir') {
      setFilter('')
      setSelected(new Set())
      void load(entry.path)
      return
    }
    setOpeningFile(entry.path)
    setContextMenu(null)
    const kind = classifyRemoteFile(entry.name)
    const addEditorTab = (mode: typeof kind.mode) => {
      useEditorStore.getState().openTab({
        sessionId: tab.id,
        sessionTitle: tab.title,
        path: entry.path,
        name: entry.name,
        mode,
        mime: kind.mime,
        size: entry.size,
      })
    }
    try {
      if (!isDesktop) {
        if (kind.mode === 'text') {
          const initial = await withTimeout(
            api.sftpReadFile(tab.id, entry.path),
            20_000,
            'The server took too long to open this file.',
          )
          setEditor(initial)
        } else {
          addToast({
            kind: 'info',
            title: 'Preview runs in the desktop app',
            message: `${kind.label} · ${entry.name}`,
          })
        }
        return
      }

      await useEditorStore.persist.rehydrate()

      if (kind.mode === 'unsupported') {
        addEditorTab('unsupported')
        await ensureEditorWindow()
        return
      }

      if (isPreviewOnly(kind.mode)) {
        addEditorTab(kind.mode)
        await ensureEditorWindow()
        return
      }

      // Text files are validated before the editor window opens, so binary
      // content never lands in an editable tab by accident.
      await withTimeout(
        api.sftpReadFile(tab.id, entry.path),
        20_000,
        'The server took too long to open this file.',
      )
      await useEditorStore.persist.rehydrate()
      addEditorTab('text')
      await ensureEditorWindow()
    } catch (openError) {
      const parsed = normalizeError(openError)
      if (isDesktop && kind.mode === 'text' && parsed.code === 'NOT_EDITABLE') {
        await useEditorStore.persist.rehydrate()
        addEditorTab('unsupported')
        await ensureEditorWindow().catch(() => undefined)
        addToast({
          kind: 'info',
          title: 'No preview available',
          message: `${entry.name} appears to be binary. Download it to open it locally.`,
        })
        return
      }
      addToast({
        kind: parsed.code === 'NOT_EDITABLE' ? 'info' : 'error',
        title:
          parsed.code === 'NOT_EDITABLE'
            ? 'This file cannot be edited here'
            : 'Could not open file',
        message:
          parsed.code === 'NOT_EDITABLE'
            ? `${parsed.message} Use Download from the right-click menu instead.`
            : parsed.message,
      })
    } finally {
      setOpeningFile(null)
    }
  }

  const openEntry = (entry: FileEntry) => {
    if (entry.kind === 'dir') {
      setFilter('')
      setSelected(new Set())
      void load(entry.path)
    } else {
      setSelected(new Set([entry.path]))
      void openEditor(entry)
    }
  }

  const downloadEntries = async (entries: FileEntry[]) => {
    if (!entries.length) return
    try {
      const dir = await api.getDownloadDir()
      addJobs(
        entries.map((entry) => ({
          sessionId: tab.id,
          sessionTitle: tab.title,
          direction: 'download' as const,
          remotePaths: [entry.path],
          localDir: dir,
        })),
      )
      addToast({
        kind: 'info',
        title:
          entries.length === 1
            ? 'Added to transfer queue'
            : `${entries.length} downloads queued`,
        message: dir,
      })
      setSelected(new Set())
    } catch (queueError) {
      addToast({
        kind: 'error',
        title: 'Could not queue download',
        message: normalizeError(queueError).message,
      })
    }
  }

  const selectedEntries = listing?.entries.filter((entry) => selected.has(entry.path)) ?? []
  const selectedFile =
    selectedEntries.length === 1 && selectedEntries[0].kind !== 'dir'
      ? selectedEntries[0]
      : null
  const selectedPathText = selectedEntries.map((entry) => entry.path).join('\n')
  const copySelectedPath = () => {
    if (!selectedEntries.length) return
    copyPath(
      selectedPathText,
      selectedEntries.length === 1
        ? selectedEntries[0].kind === 'dir'
          ? 'Folder path copied'
          : 'File path copied'
        : `${selectedEntries.length} paths copied`,
    )
  }
  const copyPathAction = () => {
    if (selectedEntries.length > 0) {
      copySelectedPath()
      return
    }
    if (listing?.path) copyPath(listing.path, 'Current path copied')
  }

  const openMkdir = () => {
    setNameValue('')
    setDialog({ type: 'mkdir' })
  }

  const openRename = () => {
    const entry = selectedEntries[0]
    if (!entry) return
    setNameValue(entry.name)
    setDialog({ type: 'rename', entry })
  }

  const openDelete = () => {
    const entries = selectedEntries
    if (!entries.length) return
    setDialog({ type: 'delete', entries })
  }

  const openChmod = (entry: FileEntry) => {
    setModeValue(modeToOctal(entry.mode))
    setDialog({ type: 'chmod', entry })
  }

  const copyPath = (path: string, title: string) => {
    const quoted = path
      .split('\n')
      .map((line) => `"${line.replace(/"/g, '\\"')}"`)
      .join('\n')
    void api
      .clipboardWriteText(quoted)
      .then(() => addToast({ kind: 'success', title, message: quoted }))
      .catch(() =>
        addToast({
          kind: 'error',
          title: 'Could not copy path',
          message: 'The system clipboard is unavailable.',
        }),
      )
  }

  const runDialog = async () => {
    if (!dialog) return
    setActionBusy(true)
    try {
      if (dialog.type === 'mkdir') {
        if (!nameValue.trim()) return
        await api.sftpMkdir(tab.id, listing?.path ?? '.', nameValue.trim())
        addToast({ kind: 'success', title: 'Folder created', message: nameValue.trim() })
      }
      if (dialog.type === 'rename') {
        if (!nameValue.trim()) return
        await api.sftpRename(tab.id, dialog.entry.path, nameValue.trim())
        addToast({ kind: 'success', title: 'Renamed', message: nameValue.trim() })
      }
      if (dialog.type === 'delete') {
        await api.sftpDelete(
          tab.id,
          dialog.entries.map((entry) => entry.path),
        )
        addToast({
          kind: 'success',
          title: `${dialog.entries.length} item${dialog.entries.length === 1 ? '' : 's'} deleted`,
        })
      }
      if (dialog.type === 'chmod') {
        const mode = Number.parseInt(modeValue, 8)
        if (!Number.isFinite(mode) || mode < 0 || mode > 0o7777) {
          throw new Error('Enter an octal mode between 0000 and 7777.')
        }
        await api.sftpChmod(tab.id, dialog.entry.path, mode)
        addToast({
          kind: 'success',
          title: 'Permissions changed',
          message: `${dialog.entry.name} · ${modeValue}`,
        })
      }
      setDialog(null)
      setSelected(new Set())
      await load(listing?.path ?? null, true)
    } catch (actionError) {
      addToast({
        kind: 'error',
        title: 'File action failed',
        message: normalizeError(actionError).message,
      })
    } finally {
      setActionBusy(false)
    }
  }

  const up = () => {
    if (!listing?.path || listing.path === '/') return
    const parent = listing.path.split('/').slice(0, -1).join('/') || '/'
    setFilter('')
    void load(parent)
  }

  const breadcrumbs = useMemo(() => {
    const path = listing?.path ?? ''
    const parts = path.split('/').filter(Boolean)
    const items: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }]
    let current = ''
    for (const part of parts) {
      current += `/${part}`
      items.push({ label: part, path: current })
    }
    return items
  }, [listing?.path])

  const isConnected = tab.status === 'connected'

  const openPaneContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('.file-browser__menu')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.defaultPrevented || isEditableTarget(event.target)) return
    event.preventDefault()
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      header: {
        title: 'SFTP',
        subtitle: listing?.path ?? 'Not connected',
        icon: <FolderOpen size={16} />,
      },
      items: [
        {
          id: 'upload-files',
          label: 'Upload files…',
          icon: <UploadCloud size={14} />,
          disabled: !isConnected,
          onSelect: () => void chooseAndUpload(),
        },
        {
          id: 'upload-folder',
          label: 'Upload a folder…',
          icon: <FolderPlus size={14} />,
          disabled: !isConnected,
          onSelect: () => void chooseAndUploadFolder(),
        },
        {
          id: 'new-folder',
          label: 'New folder…',
          icon: <FolderPlus size={14} />,
          disabled: !isConnected,
          onSelect: openMkdir,
        },
        { id: 'sftp-separator-1', separator: true },
        {
          id: 'refresh',
          label: 'Refresh',
          icon: <RefreshCw size={14} />,
          disabled: !isConnected,
          onSelect: () => void load(listing?.path ?? null),
        },
        {
          id: 'filter',
          label: 'Filter this folder',
          icon: <Search size={14} />,
          onSelect: () => setFilterOpen((open) => !open),
        },
        {
          id: 'dot-files',
          label: showHidden ? 'Hide dot files' : 'Show dot files',
          icon: showHidden ? <EyeOff size={14} /> : <Eye size={14} />,
          disabled: !isConnected,
          onSelect: () => setShowHidden((value) => !value),
        },
        { id: 'sftp-separator-2', separator: true },
        {
          id: 'copy-path',
          label: 'Copy current path',
          icon: <Copy size={14} />,
          disabled: !listing?.path,
          onSelect: () => {
            if (listing?.path) copyPath(listing.path, 'Current path copied')
          },
        },
        ...(onOpenTerminalHere
          ? [
              {
                id: 'terminal-here',
                label: 'Open terminal here',
                icon: <SquareTerminal size={14} />,
                disabled: !listing?.path,
                onSelect: () => {
                  if (listing) onOpenTerminalHere(listing.path)
                },
              },
            ]
          : []),
      ],
    })
  }

  return (
    <div
      className={cn('file-browser', compact ? 'file-browser--compact' : 'file-browser--full')}
      onContextMenu={openPaneContextMenu}
    >
      <div className="file-browser__top">
        <div className="file-browser__title">
          <span className="file-browser__title-icon">
            <FolderOpen size={16} />
          </span>
          <div>
            <strong>SFTP</strong>
            <span>{tab.profile.username ? `${tab.profile.username}@` : ''}{tab.profile.host}</span>
          </div>
        </div>
        <div className="file-browser__top-actions">
          <IconButton
            label={showHidden ? 'Hide dot files' : 'Show dot files'}
            onClick={() => setShowHidden((value) => !value)}
            active={showHidden}
          >
            {showHidden ? <EyeOff size={15} /> : <Eye size={15} />}
          </IconButton>
          {onOpenTerminalHere && (
            <IconButton
              label="Use this path in the terminal"
              onClick={() => listing && onOpenTerminalHere(listing.path)}
              disabled={!listing || !isConnected}
            >
              <SquareTerminal size={15} />
            </IconButton>
          )}
          <IconButton label="Upload files" onClick={() => void chooseAndUpload()} disabled={!isConnected}>
            <UploadCloud size={15} />
          </IconButton>
          <IconButton
            label="Upload a folder"
            onClick={() => void chooseAndUploadFolder()}
            disabled={!isConnected}
          >
            <FolderPlus size={15} />
          </IconButton>
          <IconButton label="New folder" onClick={openMkdir} disabled={!isConnected}>
            <FolderPlus size={15} />
          </IconButton>
          <div className="file-browser__menu-wrap">
            <IconButton
              label="More file actions"
              onClick={() => setMenuOpen((open) => !open)}
              disabled={!isConnected}
            >
              <MoreHorizontal size={15} />
            </IconButton>
            {menuOpen && (
              <div className="file-browser__menu">
                <button onClick={() => void load(listing?.path ?? null)}>
                  <RefreshCw size={14} /> Refresh
                </button>
                <button
                  onClick={() => {
                    if (listing?.path) copyPath(listing.path, 'Current path copied')
                    setMenuOpen(false)
                  }}
                  disabled={!listing?.path}
                >
                  <Copy size={14} /> Copy current path
                </button>
                {selectedEntries.length > 0 && (
                  <button
                    onClick={() => {
                      copySelectedPath()
                      setMenuOpen(false)
                    }}
                  >
                    <Copy size={14} />
                    {selectedEntries.length === 1
                      ? 'Copy selected path'
                      : `Copy ${selectedEntries.length} paths`}
                  </button>
                )}
                <button
                  onClick={() => {
                    setFilterOpen((open) => !open)
                    setMenuOpen(false)
                  }}
                >
                  <Search size={14} /> Filter this folder
                </button>
                {onOpenTerminalHere && (
                  <button
                    onClick={() => {
                      if (listing) onOpenTerminalHere(listing.path)
                      setMenuOpen(false)
                    }}
                  >
                    <SquareTerminal size={14} /> Open terminal here
                  </button>
                )}
                <button
                  onClick={() => {
                    if (selectedFile) void openEditor(selectedFile)
                    else if (selectedEntries.length === 1) void openEntry(selectedEntries[0])
                    setMenuOpen(false)
                  }}
                  disabled={selectedEntries.length !== 1}
                >
                  <FilePenLine size={14} />
                  {selectedEntries[0]?.kind === 'dir'
                    ? 'Open folder'
                    : openActionLabel(selectedEntries[0]?.name ?? '')}
                </button>
                {selectedFile && (
                  <>
                    <button
                      onClick={() => {
                        openChmod(selectedFile)
                        setMenuOpen(false)
                      }}
                    >
                      <KeyRound size={14} /> Permissions…
                    </button>
                    <button
                      onClick={() => {
                        setChecksumEntry(selectedFile)
                        setMenuOpen(false)
                      }}
                    >
                      <Fingerprint size={14} /> SHA-256 checksum
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    void downloadEntries(selectedEntries)
                    setMenuOpen(false)
                  }}
                  disabled={selectedEntries.length === 0}
                >
                  <ArrowDownToLine size={14} />
                  {selectedEntries.length === 1 && selectedEntries[0].kind === 'dir'
                    ? 'Download as ZIP'
                    : 'Download selected'}
                </button>
                <button
                  onClick={() => {
                    openRename()
                    setMenuOpen(false)
                  }}
                  disabled={selectedEntries.length !== 1}
                >
                  <Pencil size={14} /> Rename
                </button>
                <button
                  className="is-danger"
                  onClick={() => {
                    openDelete()
                    setMenuOpen(false)
                  }}
                  disabled={selectedEntries.length === 0}
                >
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            )}
          </div>
          {onClose && (
            <IconButton label="Close file browser" onClick={onClose}>
              <X size={15} />
            </IconButton>
          )}
        </div>
      </div>

      <div className="file-browser__path">
        <button className="path-btn" title="Home folder" onClick={() => void load(null)}>
          <Home size={14} />
        </button>
        <button className="path-btn" title="Up one folder" onClick={up} disabled={!listing?.path || listing.path === '/'}>
          <ArrowUp size={14} />
        </button>
        <div className="breadcrumbs">
          {breadcrumbs.map((crumb, index) => (
            <span key={crumb.path} className="breadcrumb">
              {index > 0 && <ChevronRight size={12} />}
              <button onClick={() => void load(crumb.path)}>{crumb.label}</button>
            </span>
          ))}
        </div>
        <button
          className="path-btn"
          title={selectedEntries.length > 0 ? 'Copy selected path' : 'Copy current path'}
          onClick={copyPathAction}
          disabled={!listing?.path && selectedEntries.length === 0}
        >
          <Copy size={14} />
        </button>
        <button className="path-btn" title="Refresh" onClick={() => void load(listing?.path ?? null)}>
          <RefreshCw size={14} className={cn(loading && 'spin')} />
        </button>
      </div>

      {filterOpen && (
        <div className="file-browser__filter">
          <Search size={13} />
          <input
            autoFocus
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter this folder…"
          />
          <button onClick={() => { setFilter(''); setFilterOpen(false) }}>
            <X size={13} />
          </button>
        </div>
      )}

      <div className="file-browser__table">
        <div className="file-browser__columns">
          <label className="file-check">
            <input
              type="checkbox"
              checked={
                filteredEntries.length > 0 && selected.size === filteredEntries.length
              }
              onChange={toggleAll}
              aria-label="Select all files"
            />
            <span />
          </label>
          <SortHeader column="name" label="Name" sort={sort} onToggle={toggleSort} />
          <SortHeader
            column="size"
            label="Size"
            sort={sort}
            onToggle={toggleSort}
            end
          />
          <SortHeader
            column="modified"
            label="Modified"
            title="Sort by last modified"
            sort={sort}
            onToggle={toggleSort}
          />
          <SortHeader column="owner" label="Owner" sort={sort} onToggle={toggleSort} />
          <SortHeader column="group" label="Group" sort={sort} onToggle={toggleSort} />
          <SortHeader column="access" label="Access" sort={sort} onToggle={toggleSort} />
        </div>

        <div className="file-browser__list">
        {loading && !listing && (
          <div className="file-browser__state">
            <Loader2 size={20} className="spin" />
            <span>Opening secure file transfer…</span>
          </div>
        )}
        {error && !loading && (
          <div className="file-browser__state file-browser__state--error">
            <AlertCircle size={20} />
            <strong>Could not list this folder</strong>
            <span>{error}</span>
            <Button size="sm" variant="secondary" onClick={() => void load(listing?.path ?? null)}>
              <RefreshCw size={13} /> Try again
            </Button>
          </div>
        )}
        {!error && !loading && filteredEntries.length === 0 && (
          <div className="file-browser__state">
            <FolderOpen size={22} />
            <strong>{filter ? 'No matching files' : 'This folder is empty'}</strong>
            <span>{filter ? 'Try a different filter.' : 'Drop files here to upload them.'}</span>
            {!filter && (
              <Button size="sm" variant="secondary" onClick={() => void chooseAndUpload()}>
                <UploadCloud size={13} /> Upload
              </Button>
            )}
          </div>
        )}
        {filteredEntries.map((entry) => (
          <div
            key={entry.path}
            className={cn(
              'file-row',
              selected.has(entry.path) && 'is-selected',
              entry.hidden && 'is-hidden-file',
            )}
            onDoubleClick={() => openEntry(entry)}
            onContextMenu={(event) => {
              event.preventDefault()
              selectOnly(entry)
              setContextMenu({
                entry,
                x: Math.min(event.clientX, window.innerWidth - 220),
                y: Math.min(event.clientY, window.innerHeight - 270),
              })
            }}
            onClick={() => {
              if (!selected.has(entry.path)) setSelected(new Set([entry.path]))
            }}
            title={rowHintFor(entry.name, entry.kind === 'dir')}
          >
            <label className="file-check" onClick={(event) => event.stopPropagation()}>
              <input
                type="checkbox"
                checked={selected.has(entry.path)}
                onChange={() => toggleSelected(entry.path)}
                aria-label={`Select ${entry.name}`}
              />
              <span />
            </label>
            <div className="file-name">
              <span className={cn('file-icon', entry.kind === 'dir' && 'is-dir')}>
                {openingFile === entry.path ? (
                  <Loader2 size={15} className="spin" />
                ) : (
                  <EntryIcon entry={entry} />
                )}
              </span>
              <span className="file-name__copy">
                <span className="file-name__label">{entry.name}</span>
                {compact && <small>{fileKindLabel(entry)}</small>}
              </span>
            </div>
            <span className="file-size">{entry.kind === 'dir' ? '—' : formatBytes(entry.size)}</span>
            <span className="file-date" title={modifiedTitle(entry.modified)}>
              {modifiedLabel(entry.modified)}
            </span>
            <span className="file-owner" title={entry.owner ?? 'Owner unavailable'}>
              {entry.owner || '—'}
            </span>
            <span className="file-group" title={entry.group ?? 'Group unavailable'}>
              {entry.group || '—'}
            </span>
            <span className="file-access" title={accessTitle(entry)}>
              {accessLabel(entry)}
            </span>
          </div>
        ))}
        </div>
      </div>

      {selected.size > 0 ? (
        <div className="file-selection">
          <span>
            {selected.size} selected
            {selected.size === 1 && <em>{selectedEntries[0]?.name}</em>}
          </span>
          <div>
            {selectedFile && (
              <button onClick={() => void openEditor(selectedFile)}>
                <FilePenLine size={14} /> {shortOpenLabel(selectedFile.name)}
              </button>
            )}
            <button onClick={copySelectedPath}>
              <Copy size={14} />
              {selectedEntries.length === 1 ? 'Copy path' : `Copy ${selectedEntries.length} paths`}
            </button>
            <button onClick={() => void downloadEntries(selectedEntries)}>
              <ArrowDownToLine size={14} />
              {selectedFile ? 'Queue download' : selectedEntries[0]?.kind === 'dir' ? 'Queue ZIP' : 'Queue download'}
            </button>
            {selected.size === 1 && (
              <button onClick={openRename}>
                <Pencil size={14} /> Rename
              </button>
            )}
            <button className="is-danger" onClick={openDelete}>
              <Trash2 size={14} /> Delete
            </button>
            <button className="file-selection__clear" onClick={() => setSelected(new Set())}>
              <X size={14} />
            </button>
          </div>
        </div>
      ) : (
        <div className="file-browser__foot">
          <span>
            {listing ? `${filteredEntries.length} item${filteredEntries.length === 1 ? '' : 's'}` : 'Secure file transfer'}
          </span>
          <span className="file-browser__encrypted">encrypted</span>
        </div>
      )}

      {contextMenu &&
        createPortal(
          <div
            className="file-context-menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <div className="file-context-menu__head">
              <span className={cn('file-icon', contextMenu.entry.kind === 'dir' && 'is-dir')}>
                <EntryIcon entry={contextMenu.entry} />
              </span>
              <span>{contextMenu.entry.name}</span>
            </div>
            <button
              onClick={() => {
                const entry = contextMenu.entry
                setContextMenu(null)
                openEntry(entry)
              }}
            >
              {contextMenu.entry.kind === 'dir' ? (
                <>
                  <FolderOpen size={14} /> Open folder
                </>
              ) : (
                <>
                  <FilePenLine size={14} /> {openActionLabel(contextMenu.entry.name)}
                </>
              )}
            </button>
            <button
              onClick={() => {
                const entry = contextMenu.entry
                setContextMenu(null)
                void downloadEntries([entry])
              }}
            >
              <Download size={14} />
              {contextMenu.entry.kind === 'dir' ? 'Queue ZIP download' : 'Queue download'}
            </button>
            {contextMenu.entry.kind !== 'dir' && (
              <>
                <button
                  onClick={() => {
                    const entry = contextMenu.entry
                    setContextMenu(null)
                    openChmod(entry)
                  }}
                >
                  <KeyRound size={14} /> Permissions…
                </button>
                <button
                  onClick={() => {
                    const entry = contextMenu.entry
                    setContextMenu(null)
                    setChecksumEntry(entry)
                  }}
                >
                  <Fingerprint size={14} /> SHA-256 checksum
                </button>
              </>
            )}
            <button
              onClick={() => {
                const entry = contextMenu.entry
                setContextMenu(null)
                copyPath(
                  entry.path,
                  entry.kind === 'dir' ? 'Folder path copied' : 'File path copied',
                )
              }}
            >
              <Copy size={14} />
              {contextMenu.entry.kind === 'dir' ? 'Copy folder path' : 'Copy file path'}
            </button>
            {onOpenTerminalHere && contextMenu.entry.kind === 'dir' && (
              <button
                onClick={() => {
                  onOpenTerminalHere(contextMenu.entry.path)
                  setContextMenu(null)
                }}
              >
                <SquareTerminal size={14} /> Terminal here
              </button>
            )}
            <div className="file-context-menu__separator" />
            <button
              onClick={() => {
                const entry = contextMenu.entry
                setContextMenu(null)
                setNameValue(entry.name)
                setDialog({ type: 'rename', entry })
              }}
            >
              <Pencil size={14} /> Rename
            </button>
            <button
              className="is-danger"
              onClick={() => {
                const entry = contextMenu.entry
                setContextMenu(null)
                setDialog({ type: 'delete', entries: [entry] })
              }}
            >
              <Trash2 size={14} /> Delete
            </button>
          </div>,
          document.body,
        )}

      {editor && (
        <FileEditor
          tab={tab}
          initial={editor}
          onClose={() => setEditor(null)}
          onSaved={() => void load(listing?.path ?? null, true)}
        />
      )}

      {checksumEntry && (
        <ChecksumDialog
          tab={tab}
          path={checksumEntry.path}
          name={checksumEntry.name}
          open={Boolean(checksumEntry)}
          onClose={() => setChecksumEntry(null)}
        />
      )}

      <Modal
        open={Boolean(uploadSkip)}
        onClose={() => setUploadSkip(null)}
        size="md"
        title="Skip common items?"
        description="This upload contains files or folders that are usually generated, installed, or hold local secrets."
        footer={
          <>
            <Button variant="ghost" onClick={() => setUploadSkip(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                if (!uploadSkip) return
                const { paths, remoteDir } = uploadSkip
                setUploadSkip(null)
                proceedUploads(paths, remoteDir, [])
              }}
            >
              Upload everything
            </Button>
            <Button
              variant="primary"
              disabled={!uploadSkip?.selected.length}
              onClick={() => {
                if (!uploadSkip) return
                const { paths, remoteDir, selected } = uploadSkip
                setUploadSkip(null)
                proceedUploads(paths, remoteDir, selected)
              }}
            >
              <UploadCloud size={14} /> Skip selected & upload
            </Button>
          </>
        }
      >
        <div className="upload-skip">
          <p>
            Checked items will be left out of this upload. Uncheck anything you need on the
            server.
          </p>
          <div className="upload-skip__list">
            {uploadSkip?.candidates.map((candidate) => (
              <label className="upload-skip__row" key={candidate.path}>
                <input
                  type="checkbox"
                  checked={uploadSkip?.selected.includes(candidate.path) ?? false}
                  onChange={() => toggleUploadSkip(candidate.path)}
                />
                <span>
                  <strong>{candidate.label}</strong>
                  <small>
                    {candidate.kind === 'dir'
                      ? `${candidate.fileCount.toLocaleString()} files`
                      : 'File'}{' '}
                    · {formatBytes(candidate.size)}
                  </small>
                </span>
              </label>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(uploadConflict)}
        onClose={() => setUploadConflict(null)}
        size="sm"
        title={
          uploadConflict?.names.length === 1
            ? 'Replace the existing item?'
            : `Replace ${uploadConflict?.names.length ?? 0} existing items?`
        }
        description={
          <span>
            {uploadConflict?.names.length === 1
              ? 'This name already exists in '
              : 'These names already exist in '}
            <code>{uploadConflict?.remoteDir}</code>.
          </span>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setUploadConflict(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!uploadConflict) return
                queueUploads(
                  uploadConflict.paths,
                  uploadConflict.remoteDir,
                  true,
                  uploadConflict.exclude,
                )
                setUploadConflict(null)
              }}
            >
              <UploadCloud size={14} /> Replace & upload
            </Button>
          </>
        }
      >
        <div className="upload-conflict">
          <p>
            Uploading replaces any existing server copy with your local version. If an item
            is a folder, files inside it are replaced too. This cannot be undone.
          </p>
          <ul>
            {uploadConflict?.names.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </div>
      </Modal>

      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        size="sm"
        title={
          dialog?.type === 'mkdir'
            ? 'New folder'
            : dialog?.type === 'rename'
              ? 'Rename item'
              : dialog?.type === 'chmod'
                ? 'File permissions'
                : 'Delete items'
        }
        description={
          dialog?.type === 'delete'
            ? 'This cannot be undone. Folders are removed with everything inside.'
            : dialog?.type === 'chmod'
              ? 'Set the octal Unix permissions. File type bits are preserved.'
              : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(null)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button
              variant={dialog?.type === 'delete' ? 'danger' : 'primary'}
              onClick={() => void runDialog()}
              loading={actionBusy}
              disabled={
                actionBusy ||
                ((dialog?.type === 'mkdir' || dialog?.type === 'rename') && !nameValue.trim()) ||
                (dialog?.type === 'chmod' && !/^[0-7]{3,4}$/.test(modeValue))
              }
            >
              {dialog?.type === 'mkdir'
                ? 'Create folder'
                : dialog?.type === 'rename'
                  ? 'Rename'
                  : dialog?.type === 'chmod'
                    ? 'Apply permissions'
                    : 'Delete'}
            </Button>
          </>
        }
      >
        {dialog?.type === 'chmod' ? (
          <div className="field">
            <label className="field__label" htmlFor="file-mode">
              Octal mode for {dialog.entry.name}
            </label>
            <input
              id="file-mode"
              className="input input--mono"
              autoFocus
              value={modeValue}
              maxLength={4}
              onChange={(event) => setModeValue(event.target.value.replace(/[^0-7]/g, ''))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void runDialog()
              }}
            />
            <div className="mode-presets">
              {[
                ['600', 'Private file'],
                ['644', 'Read-only file'],
                ['755', 'Executable / folder'],
                ['775', 'Shared folder'],
              ].map(([mode, label]) => (
                <button key={mode} onClick={() => setModeValue(mode)}>
                  <code>{mode}</code>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : dialog?.type === 'mkdir' || dialog?.type === 'rename' ? (
          <div className="field">
            <label className="field__label">Name</label>
            <input
              className="input"
              autoFocus
              value={nameValue}
              onChange={(event) => setNameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void runDialog()
              }}
            />
            <span className="field__hint">
              {dialog.type === 'mkdir' ? `Inside ${listing?.path ?? '/'}` : 'No slashes, please.'}
            </span>
          </div>
        ) : (
          <div className="delete-preview">
            {(dialog?.type === 'delete' ? dialog.entries : [])
              .slice(0, 6)
              .map((entry) => (
                <div key={entry.path}>
                  {entry.kind === 'dir' ? <Folder size={14} /> : <File size={14} />}
                  <span>{entry.name}</span>
                </div>
              ))}
            {dialog?.type === 'delete' && dialog.entries.length > 6 && (
              <span className="delete-preview__more">
                and {dialog.entries.length - 6} more…
              </span>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
