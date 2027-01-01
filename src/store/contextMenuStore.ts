import { create } from 'zustand'
import type { ReactNode } from 'react'

export interface ContextMenuHeader {
  title: string
  subtitle?: string
  icon?: ReactNode
}

export interface ContextMenuAction {
  id: string
  label: string
  icon?: ReactNode
  hint?: string
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export interface ContextMenuSeparator {
  id: string
  separator: true
}

export type ContextMenuEntry = ContextMenuAction | ContextMenuSeparator

export interface ContextMenuRequest {
  x: number
  y: number
  header?: ContextMenuHeader
  items: ContextMenuEntry[]
}

interface ContextMenuStore {
  menu: ContextMenuRequest | null
  open: (menu: ContextMenuRequest) => void
  close: () => void
}

export const useContextMenuStore = create<ContextMenuStore>((set) => ({
  menu: null,
  open: (menu) => set({ menu }),
  close: () => set({ menu: null }),
}))

export function openContextMenu(menu: ContextMenuRequest) {
  useContextMenuStore.getState().open(menu)
}

export function closeContextMenu() {
  useContextMenuStore.getState().close()
}

export function menuSeparator(id: string): ContextMenuSeparator {
  return { id, separator: true }
}
