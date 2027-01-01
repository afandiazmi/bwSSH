import {
  Box,
  Cable,
  Cloud,
  FolderDown,
  FolderOpen,
  FolderUp,
  Globe2,
  Monitor,
  MonitorPlay,
  Network,
  RadioTower,
  SquareTerminal,
  Terminal,
  Waves,
  type LucideIcon,
} from 'lucide-react'
import type { ProtocolId, ProtocolMeta, SupportTier } from '../types'

export const PROTOCOLS: ProtocolMeta[] = [
  {
    id: 'ssh',
    label: 'SSH',
    tagline: 'Secure shell',
    group: 'Terminal',
    tone: 'iris',
    tier: 'native',
    defaultPort: 22,
    needsHost: true,
    needsUsername: true,
    needsAuth: true,
    icon: 'terminal',
  },
  {
    id: 'sftp',
    label: 'SFTP',
    tagline: 'Secure files',
    group: 'Files',
    tone: 'mint',
    tier: 'native',
    defaultPort: 22,
    needsHost: true,
    needsUsername: true,
    needsAuth: true,
    icon: 'folder-up',
  },
  {
    id: 'ftp',
    label: 'FTP',
    tagline: 'File transfer',
    group: 'Files',
    tone: 'emerald',
    tier: 'soon',
    defaultPort: 21,
    needsHost: true,
    needsUsername: true,
    needsAuth: true,
    icon: 'folder-down',
  },
  {
    id: 'telnet',
    label: 'Telnet',
    tagline: 'Legacy terminal',
    group: 'Terminal',
    tone: 'amber',
    tier: 'native',
    defaultPort: 23,
    needsHost: true,
    icon: 'radio',
  },
  {
    id: 'serial',
    label: 'Serial',
    tagline: 'Console cable',
    group: 'Terminal',
    tone: 'orange',
    tier: 'native',
    needsHost: false,
    icon: 'cable',
  },
  {
    id: 'local',
    label: 'Local shell',
    tagline: 'This computer',
    group: 'Workspace',
    tone: 'slate',
    tier: 'native',
    needsHost: false,
    icon: 'square-terminal',
  },
  {
    id: 'wsl',
    label: 'WSL',
    tagline: 'Linux on Windows',
    group: 'Workspace',
    tone: 'blue',
    tier: 'native',
    needsHost: false,
    icon: 'box',
  },
  {
    id: 'rdp',
    label: 'RDP',
    tagline: 'Remote desktop',
    group: 'Desktop',
    tone: 'sky',
    tier: 'system',
    defaultPort: 3389,
    needsHost: true,
    needsUsername: true,
    icon: 'monitor',
  },
  {
    id: 'vnc',
    label: 'VNC',
    tagline: 'Screen sharing',
    group: 'Desktop',
    tone: 'rose',
    tier: 'system',
    defaultPort: 5900,
    needsHost: true,
    icon: 'monitor-play',
  },
  {
    id: 'browser',
    label: 'Browser',
    tagline: 'Web workspace',
    group: 'Workspace',
    tone: 'cyan',
    tier: 'system',
    needsHost: false,
    icon: 'globe',
  },
  {
    id: 'file',
    label: 'File',
    tagline: 'Local place',
    group: 'Workspace',
    tone: 'sand',
    tier: 'system',
    needsHost: false,
    icon: 'folder-open',
  },
  {
    id: 'mosh',
    label: 'Mosh',
    tagline: 'Roaming shell',
    group: 'Terminal',
    tone: 'violet',
    tier: 'soon',
    defaultPort: 22,
    needsHost: true,
    needsUsername: true,
    icon: 'waves',
  },
  {
    id: 'rsh',
    label: 'Rsh',
    tagline: 'Legacy shell',
    group: 'Terminal',
    tone: 'slate',
    tier: 'soon',
    defaultPort: 514,
    needsHost: true,
    needsUsername: true,
    icon: 'terminal',
  },
  {
    id: 'xdmcp',
    label: 'XDMCP',
    tagline: 'X display',
    group: 'Desktop',
    tone: 'slate',
    tier: 'soon',
    needsHost: true,
    icon: 'network',
  },
  {
    id: 's3',
    label: 'S3',
    tagline: 'Object storage',
    group: 'Files',
    tone: 'amber',
    tier: 'soon',
    needsHost: false,
    icon: 'cloud',
  },
]

export const PROTOCOL_BY_ID = Object.fromEntries(
  PROTOCOLS.map((protocol) => [protocol.id, protocol]),
) as Record<ProtocolId, ProtocolMeta>

const ICONS: Record<ProtocolId, LucideIcon> = {
  ssh: Terminal,
  sftp: FolderUp,
  ftp: FolderDown,
  telnet: RadioTower,
  serial: Cable,
  local: SquareTerminal,
  wsl: Box,
  rdp: Monitor,
  vnc: MonitorPlay,
  browser: Globe2,
  file: FolderOpen,
  mosh: Waves,
  rsh: Terminal,
  xdmcp: Network,
  s3: Cloud,
}

export function getProtocol(id: string): ProtocolMeta {
  return PROTOCOL_BY_ID[id as ProtocolId] ?? PROTOCOL_BY_ID.ssh
}

export function ProtocolIcon({
  protocol,
  size = 18,
  strokeWidth = 1.9,
  className,
}: {
  protocol: string
  size?: number
  strokeWidth?: number
  className?: string
}) {
  const meta = getProtocol(protocol)
  const Icon = ICONS[meta.id] ?? Terminal
  return <Icon size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />
}

export function tierLabel(tier: SupportTier): string {
  if (tier === 'native') return 'Native'
  if (tier === 'system') return 'System app'
  return 'Coming soon'
}

export const PROTOCOL_GROUPS: ProtocolMeta['group'][] = [
  'Terminal',
  'Files',
  'Desktop',
  'Workspace',
]

export const SUPPORTED_PROTOCOLS = PROTOCOLS.filter((protocol) => protocol.tier !== 'soon')
