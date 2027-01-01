import { useEffect } from 'react'
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Info,
  X,
} from 'lucide-react'
import { useToasts, type Toast } from '../store/toastStore'
import { cn } from '../lib/utils'

function ToastIcon({ kind, direction }: { kind: Toast['kind']; direction?: Toast['direction'] }) {
  if (kind === 'success') return <CheckCircle2 size={19} />
  if (kind === 'error') return <AlertCircle size={19} />
  if (kind === 'transfer') {
    return direction === 'download' ? <ArrowDownToLine size={19} /> : <ArrowUpFromLine size={19} />
  }
  return <Info size={19} />
}

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useToasts((state) => state.dismiss)
  useEffect(() => {
    if (toast.kind === 'transfer' && toast.indefinite) return
    if (toast.kind === 'error') return
    if (toast.action) return
    const timer = window.setTimeout(() => dismiss(toast.id), toast.kind === 'transfer' ? 4200 : 3800)
    return () => window.clearTimeout(timer)
  }, [toast, dismiss])

  return (
    <div className={cn('toast', `toast--${toast.kind}`)} role="status">
      <span className="toast__icon">
        <ToastIcon kind={toast.kind} direction={toast.direction} />
      </span>
      <div className="toast__content">
        <div className="toast__title-row">
          <span className="toast__title">{toast.title}</span>
          <button
            className="toast__close"
            aria-label="Dismiss notification"
            onClick={() => dismiss(toast.id)}
          >
            <X size={13} />
          </button>
        </div>
        {toast.message && <p className="toast__message">{toast.message}</p>}
        {toast.progress !== undefined && (
          <div className="toast__progress">
            <span style={{ width: `${Math.min(100, Math.max(0, toast.progress))}%` }} />
          </div>
        )}
        {toast.action && (
          <button
            className="toast__action"
            onClick={() => {
              toast.action?.onClick()
              dismiss(toast.id)
            }}
          >
            {toast.action.label}
          </button>
        )}
      </div>
    </div>
  )
}

export function Toaster() {
  const toasts = useToasts((state) => state.toasts)
  return (
    <div className="toaster" aria-live="polite">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  )
}
