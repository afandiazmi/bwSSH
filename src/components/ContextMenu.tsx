import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  ClipboardPaste,
  Copy,
  Redo2,
  Scissors,
  TextSelect,
  Undo2,
} from 'lucide-react'
import { api } from '../lib/api'
import { copyTextToClipboard } from '../lib/clipboard'
import { cn } from '../lib/utils'
import {
  useContextMenuStore,
  type ContextMenuEntry,
  type ContextMenuRequest,
} from '../store/contextMenuStore'

type EditableElement = HTMLInputElement | HTMLTextAreaElement | HTMLElement

export type ContextMenuSpec = Omit<ContextMenuRequest, 'x' | 'y'>
export type ContextMenuFallback = (
  target: HTMLElement,
  event: MouseEvent,
) => ContextMenuSpec | null

function nonTextInput(input: HTMLInputElement): boolean {
  return [
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ].includes(input.type)
}

function findEditable(target: HTMLElement): EditableElement | null {
  if (target instanceof HTMLInputElement) {
    return nonTextInput(target) ? null : target
  }
  if (target instanceof HTMLTextAreaElement) return target
  if (target.isContentEditable) {
    return target.closest<HTMLElement>('[contenteditable]') ?? target
  }
  return null
}

function focusEditable(element: EditableElement) {
  if (document.activeElement !== element) {
    element.focus({ preventScroll: true })
  }
}

function editableSelection(
  element: EditableElement,
): { start: number; end: number; text: string } | null {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    try {
      const start = element.selectionStart ?? 0
      const end = element.selectionEnd ?? 0
      return { start, end, text: element.value.slice(start, end) }
    } catch {
      return null
    }
  }
  if (element.isContentEditable) {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return null
    return { start: 0, end: 0, text: selection.toString() }
  }
  return null
}

function dispatchInput(element: EditableElement, inputType: string, data: string | null) {
  element.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      inputType,
      data,
    }),
  )
}

function replaceSelection(element: EditableElement, text: string) {
  focusEditable(element)
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const start = element.selectionStart ?? element.value.length
    const end = element.selectionEnd ?? start
    element.setRangeText(text, start, end, 'end')
    dispatchInput(element, text ? 'insertFromPaste' : 'deleteByCut', text || null)
    return
  }
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return
  selection.deleteFromDocument()
  if (!text) {
    dispatchInput(element, 'deleteByCut', null)
    return
  }
  const node = document.createTextNode(text)
  const range = selection.getRangeAt(0)
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  dispatchInput(element, 'insertFromPaste', text)
}

function insertText(element: EditableElement, text: string) {
  if (!text) return
  focusEditable(element)
  try {
    if (document.execCommand('insertText', false, text)) return
  } catch {
    // Fall back to editing the value or DOM range directly.
  }
  replaceSelection(element, text)
}

async function cutSelection(element: EditableElement) {
  const selection = editableSelection(element)
  if (!selection?.text) return
  const copied = await copyTextToClipboard(selection.text)
  if (!copied) return
  focusEditable(element)
  try {
    if (document.execCommand('delete')) return
  } catch {
    // Fall back to replacing the selected range.
  }
  replaceSelection(element, '')
}

async function pasteSelection(element: EditableElement) {
  const text = await api.clipboardReadText()
  if (!text) return
  insertText(element, text)
}

function selectAll(element: EditableElement) {
  focusEditable(element)
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    element.select()
    return
  }
  const range = document.createRange()
  range.selectNodeContents(element)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function runHistoryCommand(element: EditableElement, command: 'undo' | 'redo') {
  focusEditable(element)
  try {
    document.execCommand(command)
  } catch {
    // Native undo is unavailable in this webview.
  }
}

function textMenu(target: HTMLElement, x: number, y: number): ContextMenuRequest | null {
  const editable = findEditable(target)
  const selection = editable ? editableSelection(editable)?.text.trim() ?? '' : ''
  const pageSelection =
    !editable && window.getSelection() && !window.getSelection()?.isCollapsed
      ? window.getSelection()?.toString().trim() ?? ''
      : ''
  if (!editable && !pageSelection) return null

  if (!editable) {
    return {
      x,
      y,
      items: [
        {
          id: 'copy-selection',
          label: 'Copy',
          icon: <Copy size={14} />,
          hint: 'Ctrl+C',
          onSelect: () => void copyTextToClipboard(pageSelection),
        },
      ],
    }
  }

  const password = editable instanceof HTMLInputElement && editable.type === 'password'
  const hasSelection = selection.length > 0
  const items: ContextMenuEntry[] = [
    {
      id: 'undo',
      label: 'Undo',
      icon: <Undo2 size={14} />,
      hint: 'Ctrl+Z',
      onSelect: () => runHistoryCommand(editable, 'undo'),
    },
    {
      id: 'redo',
      label: 'Redo',
      icon: <Redo2 size={14} />,
      hint: 'Ctrl+Y',
      onSelect: () => runHistoryCommand(editable, 'redo'),
    },
    { id: 'history-separator', separator: true },
    {
      id: 'cut',
      label: 'Cut',
      icon: <Scissors size={14} />,
      hint: 'Ctrl+X',
      disabled: !hasSelection || password,
      onSelect: () => void cutSelection(editable),
    },
    {
      id: 'copy',
      label: 'Copy',
      icon: <Copy size={14} />,
      hint: 'Ctrl+C',
      disabled: !hasSelection || password,
      onSelect: () => {
        const text = editableSelection(editable)?.text ?? ''
        void copyTextToClipboard(text)
      },
    },
    {
      id: 'paste',
      label: 'Paste',
      icon: <ClipboardPaste size={14} />,
      hint: 'Ctrl+V',
      onSelect: () => void pasteSelection(editable),
    },
    { id: 'selection-separator', separator: true },
    {
      id: 'select-all',
      label: 'Select all',
      icon: <TextSelect size={14} />,
      hint: 'Ctrl+A',
      onSelect: () => selectAll(editable),
    },
  ]

  return { x, y, items }
}

export function ContextMenuHost({ fallback }: { fallback?: ContextMenuFallback }) {
  const menu = useContextMenuStore((state) => state.menu)
  const close = useContextMenuStore((state) => state.close)
  const open = useContextMenuStore((state) => state.open)
  const menuRef = useRef<HTMLDivElement>(null)
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback

  useLayoutEffect(() => {
    const element = menuRef.current
    if (!element || !menu) return
    const margin = 16
    const rect = element.getBoundingClientRect()
    const left = Math.max(
      margin,
      Math.min(menu.x, window.innerWidth - rect.width - margin),
    )
    const top = Math.max(
      margin,
      Math.min(menu.y, window.innerHeight - rect.height - margin),
    )
    element.style.left = `${left}px`
    element.style.top = `${top}px`
    element.style.visibility = 'visible'
  }, [menu])

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented) return
      let target = event.target instanceof Element ? event.target : null
      while (target && !(target instanceof HTMLElement)) {
        target = target.parentElement
      }
      if (!(target instanceof HTMLElement)) return
      if (
        target.closest(
          '.app-context-menu, .file-context-menu, .profile-menu, .file-browser__menu, .session-menu',
        )
      ) {
        event.preventDefault()
        return
      }

      const editableMenu = textMenu(target, event.clientX, event.clientY)
      event.preventDefault()

      if (editableMenu) {
        open(editableMenu)
        return
      }

      const spec = fallbackRef.current?.(target, event)
      if (spec) {
        open({ ...spec, x: event.clientX, y: event.clientY })
      } else {
        close()
      }
    }

    document.addEventListener('contextmenu', onContextMenu)
    return () => document.removeEventListener('contextmenu', onContextMenu)
  }, [close, open])

  useEffect(() => {
    if (!menu) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && menuRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    const onDismiss = () => close()
    const onScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Node && menuRef.current?.contains(target)) return
      close()
    }

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onDismiss)
    window.addEventListener('resize', onDismiss)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onDismiss)
      window.removeEventListener('resize', onDismiss)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [menu, close])

  if (!menu) return null

  return createPortal(
    <div
      ref={menuRef}
      className="app-context-menu"
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.header && (
        <div className="app-context-menu__head">
          {menu.header.icon && (
            <span className="app-context-menu__head-icon">{menu.header.icon}</span>
          )}
          <span className="app-context-menu__head-copy">
            <strong>{menu.header.title}</strong>
            {menu.header.subtitle && <small>{menu.header.subtitle}</small>}
          </span>
        </div>
      )}
      {menu.items.map((entry) =>
        'separator' in entry ? (
          <div key={entry.id} className="app-context-menu__separator" role="separator" />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={cn('app-context-menu__item', entry.danger && 'is-danger')}
            disabled={entry.disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              close()
              entry.onSelect()
            }}
          >
            <span className="app-context-menu__icon">{entry.icon}</span>
            <span className="app-context-menu__label">{entry.label}</span>
            {entry.hint && <span className="app-context-menu__hint">{entry.hint}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}
