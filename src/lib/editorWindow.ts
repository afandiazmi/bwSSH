import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import { emitTo } from '@tauri-apps/api/event'
import { isDesktop } from './api'

let creating: Promise<void> | null = null

export async function ensureEditorWindow(): Promise<void> {
  if (!isDesktop) return
  const existing = await WebviewWindow.getByLabel('editor').catch(() => null)
  if (existing) {
    await existing.show().catch(() => undefined)
    await existing.setFocus().catch(() => undefined)
    await emitTo('editor', 'editor://refresh', {}).catch(() => undefined)
    return
  }
  if (creating) return creating
  creating = new Promise<void>((resolve, reject) => {
    const window = new WebviewWindow('editor', {
      url: 'index.html?editor=1',
      title: 'bwSSH Editor',
      width: 1180,
      height: 780,
      minWidth: 760,
      minHeight: 480,
      resizable: true,
      center: true,
    })
    void window.once('tauri://created', () => resolve())
    void window.once('tauri://error', (event) => {
      reject(new Error(String(event.payload ?? 'The editor window could not open.')))
    })
  }).finally(() => {
    creating = null
  })
  return creating
}
