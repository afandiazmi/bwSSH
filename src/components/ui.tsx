import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Loader2, X } from 'lucide-react'
import { cn } from '../lib/utils'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'soft' | 'danger' | 'quiet'
type ButtonSize = 'sm' | 'md' | 'lg'

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  loading,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}) {
  return (
    <button
      className={cn('btn', `btn--${variant}`, `btn--${size}`, className)}
      disabled={props.disabled || loading}
      {...props}
    >
      {loading && <Loader2 size={15} className="spin" />}
      {children}
    </button>
  )
}

export function IconButton({
  label,
  className,
  children,
  active,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  active?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn('icon-btn', active && 'is-active', className)}
      {...props}
    >
      {children}
    </button>
  )
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode
  tone?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'
  className?: string
}) {
  return <span className={cn('badge', `badge--${tone}`, className)}>{children}</span>
}

export function StatusDot({ status }: { status: string }) {
  const tone =
    status === 'connected'
      ? 'online'
      : status === 'connecting'
        ? 'pending'
        : status === 'error'
          ? 'error'
          : 'offline'
  return <span className={cn('status-dot', `status-dot--${tone}`)} aria-hidden="true" />
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
  htmlFor,
}: {
  label?: string
  hint?: ReactNode
  error?: string
  children: ReactNode
  className?: string
  htmlFor?: string
}) {
  return (
    <div className={cn('field', className)}>
      {label && (
        <div className="field__top">
          <label className="field__label" htmlFor={htmlFor}>
            {label}
          </label>
          {hint && <span className="field__hint">{hint}</span>}
        </div>
      )}
      {children}
      {error && <p className="field__error">{error}</p>}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className={cn('toggle-row', disabled && 'is-disabled')}>
      <span className="toggle-row__copy">
        <span className="toggle-row__label">{label}</span>
        {description && <span className="toggle-row__description">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={cn('switch', checked && 'is-on')}
        onClick={() => onChange(!checked)}
      >
        <span className="switch__thumb">
          {checked && <Check size={10} strokeWidth={3} />}
        </span>
      </button>
    </label>
  )
}

export function Select({
  value,
  onChange,
  children,
  disabled,
  className,
  id,
}: {
  value: string | number
  onChange: (value: string) => void
  children: ReactNode
  disabled?: boolean
  className?: string
  id?: string
}) {
  return (
    <div className={cn('select-wrap', className)}>
      <select
        id={id}
        className="input select"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      <ChevronDown size={16} className="select__chevron" />
    </div>
  )
}

const modalStack: symbol[] = []

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  className,
  dismissable = true,
}: {
  open: boolean
  onClose: () => void
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  dismissable?: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const stackKey = useRef(Symbol('modal'))
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const key = stackKey.current
    modalStack.push(key)
    previousFocus.current = document.activeElement as HTMLElement
    const timer = window.setTimeout(() => {
      if (modalStack[modalStack.length - 1] !== key) return
      const target = panelRef.current?.querySelector<HTMLElement>(
        'input:not([type="hidden"]), select, textarea, button.primary-focus, [tabindex="0"]',
      )
      target?.focus()
    }, 40)
    const onKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== key) return
      if (event.key === 'Escape' && dismissable) {
        event.preventDefault()
        onCloseRef.current()
      }
      if (event.key !== 'Tab' || !panelRef.current) return
      const nodes = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null)
      if (!nodes.length) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('keydown', onKeyDown)
      const index = modalStack.lastIndexOf(key)
      if (index >= 0) modalStack.splice(index, 1)
      previousFocus.current?.focus?.()
    }
  }, [open, dismissable])

  if (!open) return null

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && dismissable) onClose()
      }}
    >
      <div
        ref={panelRef}
        className={cn('modal', `modal--${size}`, className)}
        role="dialog"
        aria-modal="true"
      >
        {(title || description) && (
          <header className="modal__header">
            <div>
              {title && <h2 className="modal__title">{title}</h2>}
              {description && <p className="modal__description">{description}</p>}
            </div>
            {dismissable && (
              <IconButton label="Close" onClick={onClose} className="modal__close">
                <X size={18} />
              </IconButton>
            )}
          </header>
        )}
        <div className="modal__body">{children}</div>
        {footer && <footer className="modal__footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}

export function EmptyIllustration({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="empty-illustration">
      <div className="empty-illustration__icon">{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  )
}
