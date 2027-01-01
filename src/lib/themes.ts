import type { ITheme } from '@xterm/xterm'

export interface TerminalTheme {
  id: string
  name: string
  description: string
  background: string
  foreground: string
  cursor: string
  selection: string
  palette: {
    black: string
    red: string
    green: string
    yellow: string
    blue: string
    magenta: string
    cyan: string
    white: string
    brightBlack: string
    brightRed: string
    brightGreen: string
    brightYellow: string
    brightBlue: string
    brightMagenta: string
    brightCyan: string
    brightWhite: string
  }
}

export const TERMINAL_THEMES: TerminalTheme[] = [
  {
    id: 'bitwise-dusk',
    name: 'BitWise Dusk',
    description: 'Aubergine calm with a lavender cursor.',
    background: '#17111f',
    foreground: '#ece7f6',
    cursor: '#c7a2ff',
    selection: '#6f42ad66',
    palette: {
      black: '#211a2d',
      red: '#ff7a90',
      green: '#69d6aa',
      yellow: '#f1c478',
      blue: '#84b7ff',
      magenta: '#d39cff',
      cyan: '#7ee0e8',
      white: '#ddd6e9',
      brightBlack: '#786d88',
      brightRed: '#ff9dad',
      brightGreen: '#8fe9c6',
      brightYellow: '#f7d99c',
      brightBlue: '#a8cbff',
      brightMagenta: '#e4bdff',
      brightCyan: '#a1edf1',
      brightWhite: '#fbf7ff',
    },
  },
  {
    id: 'iris-light',
    name: 'Iris Paper',
    description: 'A soft light terminal for daylight work.',
    background: '#fbf8ff',
    foreground: '#2c233b',
    cursor: '#6f3bb8',
    selection: '#d9c6f566',
    palette: {
      black: '#2c233b',
      red: '#c0395d',
      green: '#167b5b',
      yellow: '#9a6a0b',
      blue: '#2b63b5',
      magenta: '#8a3bb8',
      cyan: '#087c86',
      white: '#e8e1f2',
      brightBlack: '#746b83',
      brightRed: '#d94f70',
      brightGreen: '#23916f',
      brightYellow: '#b07b12',
      brightBlue: '#3c76c9',
      brightMagenta: '#9d52ca',
      brightCyan: '#15939d',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    description: 'Arctic blues, low contrast, easy on the eyes.',
    background: '#2e3440',
    foreground: '#e5e9f0',
    cursor: '#88c0d0',
    selection: '#4c566a99',
    palette: {
      black: '#3b4252',
      red: '#bf616a',
      green: '#a3be8c',
      yellow: '#ebcb8b',
      blue: '#81a1c1',
      magenta: '#b48ead',
      cyan: '#88c0d0',
      white: '#e5e9f0',
      brightBlack: '#4c566a',
      brightRed: '#d08770',
      brightGreen: '#b8d7a3',
      brightYellow: '#f0d9a0',
      brightBlue: '#8fbcbb',
      brightMagenta: '#c9a4c1',
      brightCyan: '#9ed8e0',
      brightWhite: '#eceff4',
    },
  },
  {
    id: 'solarized-dark',
    name: 'Solarized',
    description: 'The balanced classic, tuned for long sessions.',
    background: '#002b36',
    foreground: '#93a1a1',
    cursor: '#b58900',
    selection: '#586e7566',
    palette: {
      black: '#073642',
      red: '#dc322f',
      green: '#859900',
      yellow: '#b58900',
      blue: '#268bd2',
      magenta: '#d33682',
      cyan: '#2aa198',
      white: '#eee8d5',
      brightBlack: '#586e75',
      brightRed: '#cb4b16',
      brightGreen: '#93a1a1',
      brightYellow: '#657b83',
      brightBlue: '#839496',
      brightMagenta: '#6c71c4',
      brightCyan: '#93a1a1',
      brightWhite: '#fdf6e3',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Near-black focus with electric accents.',
    background: '#0b0d12',
    foreground: '#d8dee9',
    cursor: '#81d8ff',
    selection: '#2f81f766',
    palette: {
      black: '#1b1f27',
      red: '#ff6b81',
      green: '#69da9c',
      yellow: '#f3c76b',
      blue: '#67b0ff',
      magenta: '#c792ff',
      cyan: '#63e3ed',
      white: '#d6dce8',
      brightBlack: '#5c6676',
      brightRed: '#ff8b9d',
      brightGreen: '#8deab6',
      brightYellow: '#f8da94',
      brightBlue: '#8bc6ff',
      brightMagenta: '#dab6ff',
      brightCyan: '#91edf3',
      brightWhite: '#ffffff',
    },
  },
  {
    id: 'ember',
    name: 'Ember',
    description: 'Warm charcoal with apricot highlights.',
    background: '#1d1714',
    foreground: '#f4e8dc',
    cursor: '#ffad66',
    selection: '#c2682666',
    palette: {
      black: '#2a211c',
      red: '#ff7b6b',
      green: '#9fd17f',
      yellow: '#f5c46b',
      blue: '#8ab6e8',
      magenta: '#e7a1c6',
      cyan: '#86d7cb',
      white: '#e9dbcf',
      brightBlack: '#89756a',
      brightRed: '#ff9e91',
      brightGreen: '#b7e59b',
      brightYellow: '#ffdb92',
      brightBlue: '#a8cdf5',
      brightMagenta: '#f3bdd9',
      brightCyan: '#a6e7dd',
      brightWhite: '#fff8f1',
    },
  },
]

export function getTheme(id: string): TerminalTheme {
  return TERMINAL_THEMES.find((theme) => theme.id === id) ?? TERMINAL_THEMES[0]
}

export function toXtermTheme(theme: TerminalTheme): ITheme {
  return {
    background: theme.background,
    foreground: theme.foreground,
    cursor: theme.cursor,
    cursorAccent: theme.background,
    selectionBackground: theme.selection,
    selectionForeground: theme.foreground,
    black: theme.palette.black,
    red: theme.palette.red,
    green: theme.palette.green,
    yellow: theme.palette.yellow,
    blue: theme.palette.blue,
    magenta: theme.palette.magenta,
    cyan: theme.palette.cyan,
    white: theme.palette.white,
    brightBlack: theme.palette.brightBlack,
    brightRed: theme.palette.brightRed,
    brightGreen: theme.palette.brightGreen,
    brightYellow: theme.palette.brightYellow,
    brightBlue: theme.palette.brightBlue,
    brightMagenta: theme.palette.brightMagenta,
    brightCyan: theme.palette.brightCyan,
    brightWhite: theme.palette.brightWhite,
  }
}

export const FONT_OPTIONS = [
  { value: "'JetBrains Mono Variable', 'JetBrains Mono', monospace", label: 'JetBrains Mono' },
  { value: "'Cascadia Code', 'Cascadia Mono', monospace", label: 'Cascadia Code' },
  { value: "Consolas, 'Courier New', monospace", label: 'Consolas' },
  { value: "'SFMono-Regular', 'SF Mono', Menlo, monospace", label: 'SF Mono' },
  { value: "ui-monospace, 'Cascadia Code', monospace", label: 'System monospace' },
]
