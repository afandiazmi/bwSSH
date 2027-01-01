import type { SessionTab } from '../types'
import { protocolName } from './utils'

const RESET = '\x1b[0m'
const BOLD = '\x1b[1m'
const PURPLE = '\x1b[38;2;199;162;255m'
const WHITE = '\x1b[38;2;236;231;246m'
const GRAY = '\x1b[38;2;120;109;136m'
const GREEN = '\x1b[38;2;143;233;198m'

const LABEL_WIDTH = 18

function visibleLength(value: string): number {
  return value.replace(/\x1b\[[0-9;]*m/g, '').length
}

function pad(value: string, width: number): string {
  const length = visibleLength(value)
  return length >= width ? value : `${value}${' '.repeat(width - length)}`
}

function truncate(value: string, width: number): string {
  if (value.length <= width) return value
  if (width <= 1) return '…'
  return `${value.slice(0, width - 1)}…`
}

function checked(value: boolean): string {
  return value ? `${GREEN}✓${RESET}` : `${GRAY}—${RESET}`
}

function capability(label: string, value: string): string {
  return `${GRAY}${label.padEnd(LABEL_WIDTH)}${RESET} ${GRAY}:${RESET} ${value}`
}

export function renderConnectionBanner(
  tab: SessionTab,
  cols: number,
  version?: string | null,
): string {
  const width = Math.max(36, Math.min(86, cols - 1))
  const inner = width - 4
  const profile = tab.profile
  const host = profile.host || tab.title
  const username = profile.username ? `${profile.username}@` : ''
  const port = profile.port && profile.port !== 22 ? `:${profile.port}` : ''
  const auth =
    profile.authMethod === 'key'
      ? 'SSH key'
      : profile.authMethod === 'password'
        ? 'Password'
        : 'None'
  const route = profile.options.proxyJump ? 'Via jump host' : checked(true)
  const hasFiles = tab.capabilities.files
  const hasForwarding = tab.protocol === 'ssh' || tab.protocol === 'sftp'
  const hasMonitoring = tab.protocol === 'ssh'
  const versionLabel = version ? ` ${GRAY}v${version}${RESET}` : ''
  const sessionLine = truncate(
    `${protocolName(tab.protocol)} session to ${username}${host}${port}`,
    inner,
  )
  const tagline = truncate('Every connection. One calm place.', inner)
  const hint = truncate('Right-click pastes · Ctrl+Shift+F searches', inner)

  const content = [
    `${BOLD}${WHITE}bwSSH${RESET} ${GRAY}secure workspace${RESET}${versionLabel}`,
    `${GRAY}${tagline}${RESET}`,
    '',
    `${WHITE}${sessionLine}${RESET}`,
    '',
    capability('Direct SSH', route),
    capability('Authentication', `${WHITE}${auth}${RESET}`),
    capability('Encryption', checked(true)),
    capability('SFTP browser', checked(hasFiles)),
    capability('Port forwarding', checked(hasForwarding)),
    capability('Remote monitoring', checked(hasMonitoring)),
    '',
    `${GRAY}${hint}${RESET}`,
  ]

  const top = `${PURPLE}╭${'─'.repeat(width - 2)}╮${RESET}`
  const bottom = `${PURPLE}╰${'─'.repeat(width - 2)}╯${RESET}`
  const rows = content.map(
    (line) => `${PURPLE}│${RESET} ${pad(line, inner)} ${PURPLE}│${RESET}`,
  )
  return `\r\n${[top, ...rows, bottom].join('\r\n')}\r\n\r\n`
}
