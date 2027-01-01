import type { ReactNode } from 'react'
import { getProtocol, ProtocolIcon, tierLabel } from '../lib/protocols'
import { cn } from '../lib/utils'
import type { ProtocolId } from '../types'

export function ProtocolTile({
  protocol,
  size = 'md',
  className,
  badge = false,
}: {
  protocol: string
  size?: 'xs' | 'sm' | 'md' | 'lg'
  className?: string
  badge?: boolean
}) {
  const meta = getProtocol(protocol)
  return (
    <span
      className={cn(
        'protocol-tile',
        `protocol-tile--${meta.tone}`,
        `protocol-tile--${size}`,
        className,
      )}
      title={`${meta.label} · ${tierLabel(meta.tier)}`}
    >
      <ProtocolIcon protocol={protocol} size={size === 'lg' ? 24 : size === 'md' ? 19 : 16} />
      {badge && meta.tier !== 'native' && (
        <span className="protocol-tile__badge">{meta.tier === 'system' ? '↗' : '·'}</span>
      )}
    </span>
  )
}

export function ProtocolChoice({
  protocol,
  selected,
  onClick,
  compact = false,
  children,
}: {
  protocol: ProtocolId
  selected?: boolean
  onClick?: () => void
  compact?: boolean
  children?: ReactNode
}) {
  const meta = getProtocol(protocol)
  return (
    <button
      type="button"
      className={cn(
        'protocol-choice',
        selected && 'is-selected',
        compact && 'protocol-choice--compact',
      )}
      onClick={onClick}
    >
      <ProtocolTile protocol={protocol} size={compact ? 'sm' : 'md'} />
      <span className="protocol-choice__copy">
        <span className="protocol-choice__label">{meta.label}</span>
        <span className="protocol-choice__tagline">
          {meta.tier === 'system' ? 'Opens system app' : meta.tagline}
        </span>
      </span>
      {selected && <span className="protocol-choice__check" />}
    </button>
  )
}
