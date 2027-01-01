import { create } from 'zustand'

export type ToastKind = 'success' | 'error' | 'info' | 'transfer'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface Toast {
  id: string
  kind: ToastKind
  title: string
  message?: string
  progress?: number
  indefinite?: boolean
  direction?: 'upload' | 'download'
  action?: ToastAction
}

interface ToastStore {
  toasts: Toast[]
  add: (toast: Omit<Toast, 'id'> & { id?: string }) => string
  update: (id: string, patch: Partial<Omit<Toast, 'id'>>) => void
  dismiss: (id: string) => void
  clear: () => void
}

export const useToasts = create<ToastStore>((set) => ({
  toasts: [],
  add: (toast) => {
    const id = toast.id ?? crypto.randomUUID()
    set((state) => {
      const exists = state.toasts.some((item) => item.id === id)
      const next = exists
        ? state.toasts.map((item) => (item.id === id ? { ...item, ...toast, id } : item))
        : [...state.toasts, { ...toast, id }]
      return { toasts: next.slice(-5) }
    })
    return id
  },
  update: (id, patch) =>
    set((state) => ({
      toasts: state.toasts.map((toast) => (toast.id === id ? { ...toast, ...patch } : toast)),
    })),
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
  clear: () => set({ toasts: [] }),
}))

export function toastSuccess(title: string, message?: string, action?: ToastAction) {
  return useToasts.getState().add({ kind: 'success', title, message, action })
}

export function toastError(title: string, message?: string) {
  return useToasts.getState().add({ kind: 'error', title, message })
}

export function toastInfo(title: string, message?: string, action?: ToastAction) {
  return useToasts.getState().add({ kind: 'info', title, message, action })
}
