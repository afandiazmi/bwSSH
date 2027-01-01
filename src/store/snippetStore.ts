import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export interface Snippet {
  id: string
  name: string
  command: string
  runWithEnter: boolean
}

interface SnippetStore {
  snippets: Snippet[]
  add: (snippet: Omit<Snippet, 'id'>) => Snippet
  update: (id: string, patch: Partial<Omit<Snippet, 'id'>>) => void
  remove: (id: string) => void
}

const DEFAULTS: Snippet[] = [
  {
    id: 'snippet-disk',
    name: 'Disk usage',
    command: 'df -h',
    runWithEnter: true,
  },
  {
    id: 'snippet-memory',
    name: 'Memory usage',
    command: 'free -h',
    runWithEnter: true,
  },
  {
    id: 'snippet-port-list',
    name: 'Listening ports',
    command: 'ss -tulpn',
    runWithEnter: true,
  },
]

export const useSnippets = create<SnippetStore>()(
  persist(
    (set) => ({
      snippets: DEFAULTS,
      add: (snippet) => {
        const created = { ...snippet, id: crypto.randomUUID() }
        set((state) => ({ snippets: [...state.snippets, created] }))
        return created
      },
      update: (id, patch) =>
        set((state) => ({
          snippets: state.snippets.map((snippet) =>
            snippet.id === id ? { ...snippet, ...patch } : snippet,
          ),
        })),
      remove: (id) =>
        set((state) => ({
          snippets: state.snippets.filter((snippet) => snippet.id !== id),
        })),
    }),
    {
      name: 'bwssh-snippets',
      version: 1,
    },
  ),
)
