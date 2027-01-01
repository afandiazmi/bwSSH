export type ProtocolId =
  | 'ssh'
  | 'sftp'
  | 'ftp'
  | 'telnet'
  | 'serial'
  | 'local'
  | 'wsl'
  | 'rdp'
  | 'vnc'
  | 'browser'
  | 'file'
  | 'mosh'
  | 'rsh'
  | 'xdmcp'
  | 's3'

export type SupportTier = 'native' | 'system' | 'soon'

export interface ProtocolMeta {
  id: ProtocolId
  label: string
  tagline: string
  group: 'Terminal' | 'Files' | 'Desktop' | 'Workspace'
  tone: string
  tier: SupportTier
  defaultPort?: number
  needsHost?: boolean
  needsUsername?: boolean
  needsAuth?: boolean
  icon: string
}

export interface ProfileOptions {
  shell?: string | null
  workingDir?: string | null
  startupCommand?: string | null
  serialPort?: string | null
  baudRate: number
  dataBits: number
  parity: string
  stopBits: string
  flowControl: string
  browserUrl?: string | null
  wslDistro?: string | null
  ftpSecure: boolean
  rdpDomain?: string | null
  vncDisplay?: number | null
  localPath?: string | null
  proxyJump?: string | null
}

export interface Profile {
  id: string
  name: string
  protocol: ProtocolId
  host?: string | null
  port?: number | null
  username?: string | null
  folder: string
  color: string
  authMethod: string
  keyPath?: string | null
  hasPassword: boolean
  hasPassphrase: boolean
  description?: string | null
  favorite: boolean
  options: ProfileOptions
  createdAt: string
  updatedAt: string
  lastUsedAt?: string | null
}

export interface ProfileInput {
  id?: string | null
  name: string
  protocol: ProtocolId
  host?: string | null
  port?: number | null
  username?: string | null
  folder?: string | null
  color?: string | null
  authMethod?: string | null
  keyPath?: string | null
  description?: string | null
  favorite?: boolean
  options: ProfileOptions
  password?: string | null
  passphrase?: string | null
  savePassword?: boolean
  savePassphrase?: boolean
}

export interface SessionCapabilities {
  terminal: boolean
  files: boolean
  external: boolean
  secure: boolean
}

export interface SessionDescriptor {
  sessionId: string
  profileId: string
  title: string
  subtitle: string
  protocol: ProtocolId
  host?: string | null
  username?: string | null
  capabilities: SessionCapabilities
}

export interface ConnectOptions {
  cols?: number
  rows?: number
  password?: string | null
  passphrase?: string | null
  trustedFingerprint?: string | null
}

export interface HostKeyInfo {
  host: string
  port: number
  keyType: string
  fingerprint: string
  publicKey: string
  previousFingerprint?: string | null
  changed: boolean
}

export interface SessionStateEvent {
  sessionId: string
  status: string
  message?: string | null
  code?: string | null
  hostKey?: HostKeyInfo | null
  detail?: string | null
}

export interface SessionDataEvent {
  sessionId: string
  data: string
}

export interface RemoteStats {
  hostname: string
  username: string
  userCount: number
  uptimeSeconds: number
  cpuPercent: number
  memoryUsed: number
  memoryTotal: number
  diskUsed: number
  diskTotal: number
  rxBytesPerSec: number
  txBytesPerSec: number
  collectedAt: number
}

export interface SessionStatsEvent {
  sessionId: string
  stats?: RemoteStats | null
  error?: string | null
}

export interface RemoteFileContent {
  path: string
  content: string
  size: number
  modified?: number | null
}

export interface RemoteFileWriteResult {
  path: string
  size: number
  modified?: number | null
}

export interface RemoteFilePreview {
  path: string
  data: string
  size: number
  modified?: number | null
}

export interface GeneratedKey {
  privatePath: string
  publicPath: string
  publicKey: string
  fingerprint: string
  keyType: string
  encrypted: boolean
}

export interface GenerateKeyRequest {
  keyType: 'ed25519' | 'rsa' | 'ecdsa'
  comment?: string | null
  passphrase?: string | null
  privatePath: string
}

export interface McpToolInfo {
  name: string
  description: string
  control: boolean
}

export interface McpStatus {
  running: boolean
  port: number
  token?: string | null
  allowControl: boolean
  tools: McpToolInfo[]
  clientConfig?: string | null
}

export interface TransferEvent {
  sessionId: string
  transferId: string
  jobId?: string | null
  fileName: string
  direction: 'upload' | 'download'
  transferred: number
  total: number
  status: 'running' | 'done' | 'error'
  message?: string | null
}

export interface TunnelSpec {
  kind: 'local' | 'remote' | 'dynamic'
  bindHost: string
  bindPort: number
  targetHost: string
  targetPort: number
}

export interface TunnelInfo {
  id: string
  kind: 'local' | 'remote' | 'dynamic'
  bindHost: string
  bindPort: number
  targetHost?: string | null
  targetPort?: number | null
  status: string
  detail?: string | null
}

export interface RemoteChecksum {
  path: string
  sha256: string
  size: number
}

export interface LocalChecksum extends RemoteChecksum {}

export interface FileEntry {
  name: string
  path: string
  kind: 'dir' | 'file' | 'symlink'
  size: number
  modified?: number | null
  mode?: string | null
  owner?: string | null
  group?: string | null
  hidden: boolean
}

export interface DirectoryListing {
  path: string
  entries: FileEntry[]
  writable: boolean
}

export interface UploadSkipCandidate {
  path: string
  label: string
  kind: 'file' | 'dir'
  fileCount: number
  size: number
}

export interface UploadInspection {
  candidates: UploadSkipCandidate[]
  totalFiles: number
  totalBytes: number
}

export interface KnownHost {
  host: string
  port: number
  keyType: string
  fingerprint: string
  trustedAt: string
}

export interface SerialPortInfo {
  name: string
  label: string
}

export interface WslDistro {
  name: string
  isDefault: boolean
}

export interface ImportSummary {
  imported: number
  skipped: number
  source: string
}

export interface AppInfo {
  version: string
  os: string
  dataDir: string
  credentialStore: string
  profiles: number
  knownHosts: number
}

export interface AppLockStatus {
  enabled: boolean
  updatedAt?: string | null
}

export type TabStatus =
  | 'connecting'
  | 'connected'
  | 'external'
  | 'error'
  | 'closed'
  | 'disconnected'

export interface SessionTab {
  id: string
  profile: Profile
  title: string
  subtitle: string
  protocol: ProtocolId
  status: TabStatus
  detail?: string
  error?: string
  errorCode?: string
  hostKey?: HostKeyInfo
  capabilities: SessionCapabilities
  demo: boolean
  createdAt: number
  stats?: RemoteStats | null
  statsError?: string | null
}

export interface QuickConnectRequest {
  protocol: ProtocolId
  host?: string
  username?: string
  port?: number
  url?: string
}

export type CursorStyle = 'block' | 'bar' | 'underline'
export type UiTheme = 'light' | 'dark' | 'system'

export interface TerminalPreferences {
  themeId: string
  fontFamily: string
  fontSize: number
  lineHeight: number
  cursorStyle: CursorStyle
  cursorBlink: boolean
  scrollback: number
  copyOnSelect: boolean
  bell: boolean
  followTerminalCwd: boolean
  broadcastInput: boolean
  restoreTabs: boolean
  uiFontScale: number
  uiTheme: UiTheme
}
