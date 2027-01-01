export type FileViewMode = 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'unsupported'

export interface FileKindInfo {
  mode: FileViewMode
  mime?: string
  label: string
  reason?: string
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'rst', 'log', 'csv', 'tsv', 'json', 'jsonc', 'json5',
  'yaml', 'yml', 'toml', 'ini', 'conf', 'config', 'env', 'properties', 'xml',
  'html', 'htm', 'xhtml', 'css', 'scss', 'sass', 'less', 'js', 'jsx', 'mjs',
  'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte', 'py', 'pyw', 'rb', 'php',
  'java', 'kt', 'kts', 'scala', 'groovy', 'rs', 'go', 'c', 'h', 'cc', 'cpp',
  'cxx', 'hpp', 'cs', 'fs', 'fsx', 'vb', 'swift', 'm', 'mm', 'dart', 'lua',
  'pl', 'pm', 'r', 'jl', 'ex', 'exs', 'erl', 'hrl', 'clj', 'cljs', 'sql',
  'graphql', 'gql', 'proto', 'sol', 'asm', 's', 'sh', 'bash', 'zsh', 'fish',
  'ps1', 'psm1', 'bat', 'cmd', 'make', 'mk', 'cmake', 'gradle', 'dockerfile',
  'gitignore', 'gitattributes', 'editorconfig', 'npmrc', 'nvmrc', 'lock',
  'service', 'timer', 'socket', 'rules', 'tf', 'tfvars', 'hcl', 'nix',
])

const IMAGE_EXTENSIONS = new Map<string, string>([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['jfif', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'],
  ['svg', 'image/svg+xml'],
  ['avif', 'image/avif'],
  ['apng', 'image/apng'],
])

const AUDIO_EXTENSIONS = new Map<string, string>([
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['ogg', 'audio/ogg'],
  ['oga', 'audio/ogg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['flac', 'audio/flac'],
  ['opus', 'audio/ogg'],
])

const VIDEO_EXTENSIONS = new Map<string, string>([
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['ogv', 'video/ogg'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
])

const UNSUPPORTED_EXTENSIONS = new Map<string, string>([
  ['doc', 'Word document'],
  ['docx', 'Word document'],
  ['xls', 'Excel workbook'],
  ['xlsx', 'Excel workbook'],
  ['ppt', 'PowerPoint presentation'],
  ['pptx', 'PowerPoint presentation'],
  ['odt', 'OpenDocument text'],
  ['ods', 'OpenDocument spreadsheet'],
  ['odp', 'OpenDocument presentation'],
  ['rtf', 'Rich Text document'],
  ['pages', 'Pages document'],
  ['numbers', 'Numbers spreadsheet'],
  ['key', 'Keynote presentation'],
  ['zip', 'ZIP archive'],
  ['tar', 'TAR archive'],
  ['gz', 'Gzip archive'],
  ['tgz', 'Gzip archive'],
  ['bz2', 'Bzip2 archive'],
  ['xz', 'XZ archive'],
  ['7z', '7-Zip archive'],
  ['rar', 'RAR archive'],
  ['apk', 'Android package'],
  ['ipa', 'iOS package'],
  ['jar', 'Java archive'],
  ['deb', 'Debian package'],
  ['rpm', 'RPM package'],
  ['epub', 'EPUB book'],
  ['mobi', 'Mobipocket book'],
  ['psd', 'Photoshop document'],
  ['ai', 'Illustrator document'],
  ['eps', 'PostScript document'],
  ['heic', 'HEIC image'],
  ['heif', 'HEIF image'],
  ['tif', 'TIFF image'],
  ['tiff', 'TIFF image'],
  ['raw', 'Camera raw image'],
  ['cr2', 'Camera raw image'],
  ['nef', 'Camera raw image'],
  ['sqlite', 'SQLite database'],
  ['db', 'Database file'],
  ['vmdk', 'Virtual disk'],
  ['qcow2', 'Virtual disk'],
  ['exe', 'Windows executable'],
  ['msi', 'Windows installer'],
  ['dll', 'Windows library'],
  ['so', 'Shared library'],
  ['dylib', 'macOS library'],
  ['bin', 'Binary file'],
  ['iso', 'Disk image'],
  ['dmg', 'Disk image'],
  ['ttf', 'Font file'],
  ['otf', 'Font file'],
  ['woff', 'Web font'],
  ['woff2', 'Web font'],
])

function extensionOf(name: string): string {
  const clean = name.toLowerCase().split('?')[0]
  const index = clean.lastIndexOf('.')
  if (index < 0 || index === clean.length - 1) return ''
  return clean.slice(index + 1)
}

export function classifyRemoteFile(name: string): FileKindInfo {
  const extension = extensionOf(name)
  if (extension === 'pdf') {
    return { mode: 'pdf', mime: 'application/pdf', label: 'PDF document' }
  }
  const image = IMAGE_EXTENSIONS.get(extension)
  if (image) {
    return { mode: 'image', mime: image, label: 'Image' }
  }
  const audio = AUDIO_EXTENSIONS.get(extension)
  if (audio) {
    return { mode: 'audio', mime: audio, label: 'Audio' }
  }
  const video = VIDEO_EXTENSIONS.get(extension)
  if (video) {
    return { mode: 'video', mime: video, label: 'Video' }
  }
  if (TEXT_EXTENSIONS.has(extension) || extension === '') {
    return { mode: 'text', label: 'Text / code' }
  }
  const unsupported = UNSUPPORTED_EXTENSIONS.get(extension)
  if (unsupported) {
    return {
      mode: 'unsupported',
      label: unsupported,
      reason: `${unsupported} files cannot be previewed or edited inside bwSSH. Download the file to open it in its desktop app.`,
    }
  }
  return {
    mode: 'text',
    label: 'Text / code',
    reason: 'Unknown extensions are opened in the text editor. Binary files are rejected by the server-side safety check.',
  }
}

export function isPreviewOnly(mode: FileViewMode): boolean {
  return mode === 'image' || mode === 'pdf' || mode === 'audio' || mode === 'video'
}

export function filePreviewLimitLabel(mode: FileViewMode): string {
  if (mode === 'pdf') return 'PDF preview is limited to 32 MB.'
  if (mode === 'image') return 'Image preview is limited to 32 MB.'
  if (mode === 'audio' || mode === 'video') return 'Media preview is limited to 32 MB.'
  return ''
}
