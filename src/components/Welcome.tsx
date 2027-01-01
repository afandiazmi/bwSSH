import { useMemo, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  FileUp,
  Import,
  Keyboard,
  Plus,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Wand2,
} from 'lucide-react'
import type { AppInfo, Profile, ProtocolId } from '../types'
import { BrandMark } from './Brand'
import { ProtocolTile } from './ProtocolTile'
import { ProtocolIcon, getProtocol } from '../lib/protocols'
import { SHORTCUTS, cn, endpointFor, greeting, relativeTime } from '../lib/utils'
import { useSettings } from '../store/settingsStore'

const QUICK_PROTOCOLS: ProtocolId[] = ['ssh', 'sftp', 'telnet', 'rdp', 'vnc', 'browser']
const STARTERS: ProtocolId[] = [
  'ssh',
  'sftp',
  'local',
  'serial',
  'rdp',
  'vnc',
  'telnet',
  'browser',
]

export interface QuickConnectValue {
  protocol: ProtocolId
  raw: string
}

interface WelcomeProps {
  profiles: Profile[]
  appInfo: AppInfo | null
  tabCount: number
  onQuickConnect: (value: QuickConnectValue) => void
  onNew: (protocol?: ProtocolId) => void
  onOpenProfile: (profile: Profile) => void
  onImportSshConfig: () => void
  onPalette: () => void
}

const QUICK_PLACEHOLDER: Record<string, string> = {
  ssh: 'deploy@server or ssh://deploy@10.0.0.4:22',
  sftp: 'files@server or sftp://files@10.0.0.8',
  telnet: 'admin@10.20.0.2',
  rdp: '10.20.0.48',
  vnc: '10.20.0.21:5900',
  browser: 'https://intranet.bitwise.local',
}

export function Welcome({
  profiles,
  appInfo,
  tabCount,
  onQuickConnect,
  onNew,
  onOpenProfile,
  onImportSshConfig,
  onPalette,
}: WelcomeProps) {
  const [protocol, setProtocol] = useState<ProtocolId>('ssh')
  const [value, setValue] = useState('')
  const [protocolOpen, setProtocolOpen] = useState(false)
  const uiTheme = useSettings((state) => state.uiTheme)

  const recent = useMemo(() => {
    return [...profiles]
      .sort((a, b) => {
        const aTime = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0
        const bTime = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0
        return bTime - aTime
      })
      .slice(0, 3)
  }, [profiles])

  const favoriteCount = profiles.filter((profile) => profile.favorite).length
  const secureCount = profiles.filter((profile) => profile.hasPassword || profile.hasPassphrase).length
  const meta = getProtocol(protocol)

  const submit = () => {
    if (!value.trim()) {
      onNew(protocol)
      return
    }
    onQuickConnect({ protocol, raw: value.trim() })
  }

  return (
    <div className="welcome">
      <section className="welcome__intro">
        <div>
          <div className="welcome__eyebrow">
            <span className="welcome__eyebrow-dot" />
            Your workspace
          </div>
          <h1 className="welcome__title">{greeting()}</h1>
          <p className="welcome__subtitle">
            Every connection, one calm place. Where would you like to go?
          </p>
        </div>
        <div className="welcome__intro-actions">
          <button className="soft-action" onClick={onPalette}>
            <Keyboard size={15} />
            <span>Command palette</span>
            <kbd>{SHORTCUTS.palette}</kbd>
          </button>
          <button className="soft-action" onClick={onImportSshConfig}>
            <Import size={15} />
            <span>Import SSH config</span>
          </button>
        </div>
      </section>

      <section className="hero">
        <div className="hero__noise" />
        <div className="hero__grid" />
        <div className="hero__content">
          <div className="hero__badge">
            <Sparkles size={13} />
            <span>One click from anywhere</span>
          </div>
          <h2>Make the next connection feel effortless.</h2>
          <p>
            SSH, SFTP, serial consoles, desktops and local shells — together, without the noise.
          </p>
          <div className={cn('quick-connect', protocolOpen && 'is-open')}>
            <div className="quick-connect__protocol">
              <button
                className="quick-connect__protocol-btn"
                onClick={() => setProtocolOpen((open) => !open)}
                aria-haspopup="listbox"
                aria-expanded={protocolOpen}
              >
                <ProtocolTile protocol={protocol} size="xs" />
                <span>{meta.label}</span>
                <ChevronDown size={13} />
              </button>
              {protocolOpen && (
                <div className="quick-connect__menu" role="listbox">
                  {QUICK_PROTOCOLS.map((item) => {
                    const option = getProtocol(item)
                    return (
                      <button
                        key={item}
                        role="option"
                        aria-selected={item === protocol}
                        className={cn(item === protocol && 'is-selected')}
                        onClick={() => {
                          setProtocol(item)
                          setProtocolOpen(false)
                        }}
                      >
                        <ProtocolTile protocol={item} size="xs" />
                        <span>
                          {option.label}
                          <small>{option.tagline}</small>
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="quick-connect__divider" />
            <input
              value={value}
              onChange={(event) => setValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submit()
              }}
              placeholder={QUICK_PLACEHOLDER[protocol]}
              aria-label="Quick connect"
              spellCheck={false}
            />
            <button className="quick-connect__go" onClick={submit} aria-label="Connect">
              <ArrowRight size={18} />
            </button>
          </div>
          <div className="hero__footnote">
            <span>
              <ShieldCheck size={13} /> Passwords stay in your OS vault
            </span>
            <span className="hero__footnote-sep" />
            <span>Rust-powered core</span>
            <span className="hero__footnote-sep" />
            <span>Drag & drop files anywhere</span>
          </div>
        </div>
        <div className="hero__visual" aria-hidden="true">
          <div className="hero__halo" />
          <div className="hero__orbit hero__orbit--one" />
          <div className="hero__orbit hero__orbit--two" />
          <span className="hero__chip hero__chip--ssh">
            <ProtocolIcon protocol="ssh" size={17} />
            ssh
          </span>
          <span className="hero__chip hero__chip--files">
            <ProtocolIcon protocol="sftp" size={17} />
            sftp
          </span>
          <span className="hero__chip hero__chip--rdp">
            <ProtocolIcon protocol="rdp" size={17} />
            rdp
          </span>
          <span className="hero__chip hero__chip--serial">
            <ProtocolIcon protocol="serial" size={17} />
            115200
          </span>
          <div className="hero__owl">
            <BrandMark size={212} glow />
          </div>
        </div>
      </section>

      <div className="welcome__columns">
        <div className="welcome__main">
          <section className="panel">
            <div className="panel__head">
              <div>
                <h3>Pick up where you left off</h3>
                <p>Your most recent destinations, ready to go.</p>
              </div>
              <button className="text-action" onClick={onPalette}>
                View all <ArrowRight size={13} />
              </button>
            </div>
            {recent.length > 0 ? (
              <div className="recent-grid">
                {recent.map((profile) => (
                  <button
                    key={profile.id}
                    className="recent-card"
                    onClick={() => onOpenProfile(profile)}
                  >
                    <div className="recent-card__top">
                      <ProtocolTile protocol={profile.protocol} size="sm" />
                      <span className="recent-card__arrow">
                        <ArrowUpRight size={15} />
                      </span>
                    </div>
                    <span className="recent-card__name">{profile.name}</span>
                    <span className="recent-card__endpoint">{endpointFor(profile)}</span>
                    <span className="recent-card__meta">
                      {profile.lastUsedAt ? relativeTime(profile.lastUsedAt) : 'Not opened yet'}
                      <span>·</span>
                      {getProtocol(profile.protocol).label}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="recent-empty">
                <Terminal size={22} />
                <div>
                  <strong>No recent connections</strong>
                  <span>Your last-used hosts will appear here.</span>
                </div>
                <button onClick={() => onNew('ssh')}>
                  <Plus size={14} /> Add a host
                </button>
              </div>
            )}
          </section>

          <section className="panel panel--streamlined">
            <div className="panel__head">
              <div>
                <h3>Start something new</h3>
                <p>Native where it matters. Clear about everything else.</p>
              </div>
              <button className="text-action" onClick={() => onNew()}>
                All types <ArrowRight size={13} />
              </button>
            </div>
            <div className="starter-grid">
              {STARTERS.map((item) => {
                const protocolMeta = getProtocol(item)
                return (
                  <button className="starter" key={item} onClick={() => onNew(item)}>
                    <ProtocolTile protocol={item} size="md" />
                    <span className="starter__copy">
                      <strong>{protocolMeta.label}</strong>
                      <small>
                        {protocolMeta.tier === 'system' ? 'System app' : protocolMeta.tagline}
                      </small>
                    </span>
                    <Plus size={14} className="starter__plus" />
                  </button>
                )
              })}
            </div>
          </section>
        </div>

        <aside className="welcome__rail">
          <section className="glance-card">
            <div className="glance-card__head">
              <span className="glance-card__icon">
                <Wand2 size={17} />
              </span>
              <div>
                <h3>At a glance</h3>
                <p>This workspace</p>
              </div>
            </div>
            <div className="glance-stats">
              <div>
                <strong>{profiles.length}</strong>
                <span>connections</span>
              </div>
              <div>
                <strong>{tabCount}</strong>
                <span>open tabs</span>
              </div>
              <div>
                <strong>{secureCount}</strong>
                <span>in vault</span>
              </div>
            </div>
            <div className="glance-foot">
              <Star size={13} />
              <span>
                {favoriteCount > 0
                  ? `${favoriteCount} pinned favourite${favoriteCount === 1 ? '' : 's'}`
                  : 'Pin a favourite for one-click access'}
              </span>
            </div>
          </section>

          <section className="tip-card">
            <span className="tip-card__icon">
              <FileUp size={16} />
            </span>
            <div>
              <strong>Drop a file on any SSH tab</strong>
              <p>It uploads straight into the folder you're browsing. No extra dialogs.</p>
            </div>
          </section>

          <button className="palette-card" onClick={onPalette}>
            <div className="palette-card__keys">
              <kbd>{SHORTCUTS.palette}</kbd>
            </div>
            <div>
              <strong>Move at the speed of thought</strong>
              <span>Jump to a host or command from anywhere.</span>
            </div>
            <ArrowRight size={15} />
          </button>
        </aside>
      </div>

      <footer className="welcome__footer">
        <span>bwSSH {appInfo?.version ?? '0.4.14'}</span>
        <span>·</span>
        <span>by BitWise Technology Solutions</span>
        <span className="welcome__footer-spacer" />
        <span className="welcome__footer-rust">
          {uiTheme === 'dark' ? 'Crafted with Rust' : 'Crafted with Rust · designed for focus'}
        </span>
      </footer>
    </div>
  )
}
