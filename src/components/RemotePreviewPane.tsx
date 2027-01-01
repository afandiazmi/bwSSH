import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileQuestion,
  FileText,
  Image as ImageIcon,
  Loader2,
  Music2,
  RefreshCw,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import type { EditorTab } from '../store/editorStore'
import type { RemoteFilePreview } from '../types'
import { api, normalizeError } from '../lib/api'
import { base64ToBytes, cn, formatBytes } from '../lib/utils'
import { classifyRemoteFile, filePreviewLimitLabel } from '../lib/fileKinds'
import { Button } from './ui'

interface PreviewPaneProps {
  tab: EditorTab
  active: boolean
  onRequestClose: () => void
}

function KindIcon({ tab, size = 15 }: { tab: EditorTab; size?: number }) {
  if (tab.mode === 'image') return <ImageIcon size={size} />
  if (tab.mode === 'pdf') return <FileText size={size} />
  if (tab.mode === 'audio') return <Music2 size={size} />
  if (tab.mode === 'video') return <Video size={size} />
  if (tab.mode === 'unsupported') return <FileQuestion size={size} />
  return <FileText size={size} />
}

export function RemotePreviewPane({ tab, active, onRequestClose }: PreviewPaneProps) {
  const [preview, setPreview] = useState<RemoteFilePreview | null>(null)
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const kind = classifyRemoteFile(tab.name)
  const mime = tab.mime ?? kind.mime ?? 'application/octet-stream'

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.sftpReadPreview(tab.sessionId, tab.path)
      setPreview(result)
      setBytes(base64ToBytes(result.data))
    } catch (loadError) {
      setError(normalizeError(loadError).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setPreview(null)
    setBytes(null)
    setObjectUrl(null)
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.sessionId, tab.path])

  useEffect(() => {
    if (!bytes || tab.mode === 'pdf') {
      setObjectUrl(null)
      return
    }
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    const url = URL.createObjectURL(new Blob([buffer], { type: mime }))
    setObjectUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [bytes, mime, tab.mode])

  return (
    <section className={cn('remote-editor-pane', 'remote-preview-pane', active && 'is-active')}>
      <header className="remote-editor-pathbar">
        <span className="remote-editor-pathbar__icon">
          <KindIcon tab={tab} />
        </span>
        <div className="remote-editor-pathbar__copy">
          <strong>{tab.name}</strong>
          <span title={tab.path}>
            {tab.sessionTitle} · <code>{tab.path}</code>
          </span>
        </div>
        <span className="preview-only-chip">Preview only</span>
        <button
          className="remote-editor-icon"
          onClick={() => void load()}
          disabled={loading}
          title="Reload preview"
        >
          <RefreshCw size={14} className={cn(loading && 'spin')} />
        </button>
        <button
          className="remote-editor-icon"
          onClick={onRequestClose}
          title="Close this file"
        >
          <X size={15} />
        </button>
      </header>

      {loading ? (
        <div className="remote-editor-state">
          <Loader2 size={22} className="spin" />
          <span>Loading {kind.label.toLowerCase()}…</span>
        </div>
      ) : error ? (
        <div className="remote-editor-state is-error">
          <AlertTriangle size={24} />
          <strong>Preview unavailable</strong>
          <span>{error}</span>
          <span>{filePreviewLimitLabel(tab.mode)}</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            <RefreshCw size={13} /> Try again
          </Button>
        </div>
      ) : tab.mode === 'image' && objectUrl ? (
        <div className="image-preview">
          <div className="image-preview__checker" />
          <img src={objectUrl} alt={tab.name} />
        </div>
      ) : tab.mode === 'audio' && objectUrl ? (
        <div className="media-preview">
          <span className="media-preview__icon">
            <Music2 size={42} />
          </span>
          <strong>{tab.name}</strong>
          <audio controls src={objectUrl} />
          <small>{formatBytes(preview?.size ?? tab.size ?? 0)}</small>
        </div>
      ) : tab.mode === 'video' && objectUrl ? (
        <div className="video-preview">
          <video controls src={objectUrl} />
        </div>
      ) : tab.mode === 'pdf' && bytes ? (
        <PdfPreview bytes={bytes} name={tab.name} />
      ) : (
        <div className="remote-editor-state is-error">
          <AlertTriangle size={24} />
          <strong>Preview unavailable</strong>
          <span>This file type is not supported by the preview renderer.</span>
        </div>
      )}

      <footer className="remote-editor-statusbar">
        <span>{kind.label}</span>
        <span className="foot-sep" />
        <span>{mime}</span>
        <span className="foot-sep" />
        <span>{formatBytes(preview?.size ?? tab.size ?? 0)}</span>
        <span className="remote-editor-statusbar__spacer" />
        <span className="preview-only-note">
          <Download size={12} /> Use SFTP Download to keep this file
        </span>
      </footer>
    </section>
  )
}

function PdfPreview({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [pageCount, setPageCount] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let destroyDocument: (() => void) | null = null
    setLoading(true)
    setError(null)
    setDocument(null)
    setPageNumber(1)
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist')
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        const buffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) })
        destroyDocument = () => {
          void loadingTask.destroy()
        }
        const loadedDocument = await loadingTask.promise
        if (cancelled) {
          destroyDocument()
          return
        }
        setDocument(loadedDocument)
        setPageCount(loadedDocument.numPages)
        setLoading(false)
      } catch (loadError) {
        if (!cancelled) {
          setError(normalizeError(loadError).message)
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
      destroyDocument?.()
    }
  }, [bytes])

  useEffect(() => {
    if (!document || !canvasRef.current) return
    let cancelled = false
    let task: { cancel: () => void } | null = null
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const page = await document.getPage(pageNumber)
        if (cancelled || !canvasRef.current) return
        const dpr = window.devicePixelRatio || 1
        const viewport = page.getViewport({ scale: 1.25 * zoom })
        const canvas = canvasRef.current
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        const renderTask = page.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        })
        task = renderTask
        await renderTask.promise
        if (!cancelled) setLoading(false)
      } catch (renderError) {
        if (
          !cancelled &&
          !(renderError instanceof Error && renderError.name === 'RenderingCancelledException')
        ) {
          setError(normalizeError(renderError).message)
          setLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [document, pageNumber, zoom])

  return (
    <div className="pdf-preview">
      <div className="pdf-preview__toolbar">
        <button
          className="pdf-tool"
          onClick={() => setPageNumber((page) => Math.max(1, page - 1))}
          disabled={pageNumber <= 1}
          title="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span>
          Page {pageNumber} / {pageCount || '—'}
        </span>
        <button
          className="pdf-tool"
          onClick={() => setPageNumber((page) => Math.min(pageCount || 1, page + 1))}
          disabled={pageNumber >= pageCount}
          title="Next page"
        >
          <ChevronRight size={15} />
        </button>
        <span className="pdf-preview__spacer" />
        <button
          className="pdf-tool"
          onClick={() => setZoom((value) => Math.max(0.5, Number((value - 0.15).toFixed(2))))}
          title="Zoom out"
        >
          <ZoomOut size={14} />
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          className="pdf-tool"
          onClick={() => setZoom((value) => Math.min(3, Number((value + 0.15).toFixed(2))))}
          title="Zoom in"
        >
          <ZoomIn size={14} />
        </button>
      </div>
      <div className="pdf-preview__canvas-wrap">
        {loading && (
          <div className="pdf-preview__loading">
            <Loader2 size={20} className="spin" />
            <span>Rendering {name}…</span>
          </div>
        )}
        {error && (
          <div className="pdf-preview__loading is-error">
            <AlertTriangle size={20} />
            <strong>Could not render this PDF</strong>
            <span>{error}</span>
          </div>
        )}
        <canvas ref={canvasRef} aria-label={`PDF preview of ${name}`} />
      </div>
    </div>
  )
}

export function RemoteUnsupportedPane({
  tab,
  active,
  onRequestClose,
}: PreviewPaneProps) {
  const classified = classifyRemoteFile(tab.name)
  const kind =
    tab.mode === 'unsupported' && classified.mode === 'text'
      ? {
          mode: 'unsupported' as const,
          label: 'Binary file',
          reason:
            'The text editor rejected this file because it is not UTF-8 text. It cannot be previewed inside bwSSH.',
        }
      : classified
  return (
    <section className={cn('remote-editor-pane', 'remote-preview-pane', active && 'is-active')}>
      <header className="remote-editor-pathbar">
        <span className="remote-editor-pathbar__icon">
          <FileQuestion size={15} />
        </span>
        <div className="remote-editor-pathbar__copy">
          <strong>{tab.name}</strong>
          <span title={tab.path}>
            {tab.sessionTitle} · <code>{tab.path}</code>
          </span>
        </div>
        <span className="preview-only-chip is-muted">No preview</span>
        <button
          className="remote-editor-icon"
          onClick={onRequestClose}
          title="Close this file"
        >
          <X size={15} />
        </button>
      </header>
      <div className="remote-editor-state">
        <FileQuestion size={34} />
        <strong>{kind.label}</strong>
        <span>{kind.reason ?? 'This file cannot be previewed or edited inside bwSSH.'}</span>
        <span>{formatBytes(tab.size ?? 0)}</span>
        <span className="unsupported-hint">
          Use <strong>Download</strong> in the SFTP browser to open it with a desktop app.
        </span>
      </div>
      <footer className="remote-editor-statusbar">
        <span>{kind.label}</span>
        <span className="foot-sep" />
        <span>{formatBytes(tab.size ?? 0)}</span>
        <span className="remote-editor-statusbar__spacer" />
        <span className="preview-only-note">Not editable</span>
      </footer>
    </section>
  )
}
