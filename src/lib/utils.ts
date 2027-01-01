import type { FileEntry, Profile, ProfileInput, ProfileOptions } from '../types'

export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export const SHORTCUTS = {
  palette: IS_MAC ? '⌘⇧P' : 'Ctrl Shift P',
  newConnection: IS_MAC ? '⌘⇧N' : 'Ctrl Shift N',
  closeTab: IS_MAC ? '⌘⇧W' : 'Ctrl Shift W',
  terminalSearch: IS_MAC ? '⌘F' : 'Ctrl F',
} as const

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  if (!Number.isFinite(bytes)) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

export function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

export function formatUptime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds)) return '—'
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor((seconds % 86_400) / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function formatDate(seconds?: number | null): string {
  if (!seconds) return '—'
  const date = new Date(seconds * 1000)
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  })
}

export function relativeTime(value?: string | null): string {
  if (!value) return 'Never'
  const then = new Date(value).getTime()
  if (Number.isNaN(then)) return 'Never'
  const delta = Date.now() - then
  const minutes = Math.round(delta / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function greeting(date = new Date()): string {
  const hour = date.getHours()
  if (hour < 5) return 'Still up?'
  if (hour < 12) return 'Good morning.'
  if (hour < 18) return 'Good afternoon.'
  return 'Good evening.'
}

export function endpointFor(profile: Profile): string {
  if (['local', 'wsl'].includes(profile.protocol)) return profile.name
  if (profile.protocol === 'browser') {
    return profile.options.browserUrl || profile.host || profile.name
  }
  if (profile.protocol === 'file') return profile.options.localPath || profile.name
  if (profile.protocol === 'serial') return profile.options.serialPort || profile.name
  const host = profile.host || ''
  const user = profile.username ? `${profile.username}@` : ''
  const port = profile.port ? `:${profile.port}` : ''
  return `${user}${host}${port}` || profile.name
}

export function protocolName(protocol: string): string {
  if (protocol === 'ssh') return 'SSH'
  if (protocol === 'sftp') return 'SFTP'
  if (protocol === 'rdp') return 'Remote Desktop'
  if (protocol === 'vnc') return 'VNC'
  if (protocol === 'local') return 'Local shell'
  if (protocol === 'wsl') return 'WSL'
  if (protocol === 'ftp') return 'FTP'
  if (protocol === 'browser') return 'Browser'
  if (protocol === 'file') return 'File'
  return protocol.charAt(0).toUpperCase() + protocol.slice(1)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export function textToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function fileKindLabel(entry: FileEntry): string {
  if (entry.kind === 'dir') return 'Folder'
  if (entry.kind === 'symlink') return 'Link'
  const extension = entry.name.split('.').pop()?.toLowerCase()
  if (!extension) return 'File'
  const labels: Record<string, string> = {
    txt: 'Text',
    md: 'Markdown',
    json: 'JSON',
    js: 'JavaScript',
    ts: 'TypeScript',
    tsx: 'TypeScript',
    jsx: 'JavaScript',
    css: 'Stylesheet',
    html: 'HTML',
    yml: 'YAML',
    yaml: 'YAML',
    toml: 'TOML',
    sh: 'Shell',
    ps1: 'PowerShell',
    py: 'Python',
    rs: 'Rust',
    go: 'Go',
    zip: 'Archive',
    tar: 'Archive',
    gz: 'Archive',
    png: 'Image',
    jpg: 'Image',
    jpeg: 'Image',
    svg: 'Image',
    pdf: 'PDF',
    log: 'Log',
    conf: 'Config',
  }
  return labels[extension] ?? `${extension.toUpperCase()} file`
}

export function defaultOptions(): ProfileOptions {
  return {
    shell: null,
    workingDir: null,
    startupCommand: null,
    serialPort: null,
    baudRate: 115200,
    dataBits: 8,
    parity: 'none',
    stopBits: '1',
    flowControl: 'none',
    browserUrl: null,
    wslDistro: null,
    ftpSecure: false,
    rdpDomain: null,
    vncDisplay: null,
    localPath: null,
    proxyJump: null,
  }
}

export function splitPath(path: string): Array<{ label: string; path: string }> {
  const parts = path.split('/').filter(Boolean)
  const result = [{ label: '/', path: '/' }]
  let current = ''
  for (const part of parts) {
    current += `/${part}`
    result.push({ label: part, path: current })
  }
  return result
}

export function profileToInput(
  profile: Profile,
  overrides: Partial<ProfileInput> = {},
): ProfileInput {
  return {
    id: profile.id,
    name: profile.name,
    protocol: profile.protocol,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    folder: profile.folder,
    color: profile.color,
    authMethod: profile.authMethod,
    keyPath: profile.keyPath,
    description: profile.description,
    favorite: profile.favorite,
    options: profile.options,
    savePassword: profile.hasPassword,
    savePassphrase: profile.hasPassphrase,
    ...overrides,
  }
}

export function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\x1b\[[0-9;]*m/g, '')
}
