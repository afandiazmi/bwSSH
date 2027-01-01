import { cn } from '../lib/utils'

export function BrandMark({
  size = 30,
  className,
  glow = false,
}: {
  size?: number
  className?: string
  glow?: boolean
}) {
  return (
    <img
      src="/brand-mark.svg"
      alt=""
      width={size}
      height={Math.round(size * 1.1)}
      className={cn('brand-mark', glow && 'brand-mark--glow', className)}
      draggable={false}
    />
  )
}

export function Brand({
  collapsed = false,
  onClick,
}: {
  collapsed?: boolean
  onClick?: () => void
}) {
  return (
    <button
      className={cn('brand', collapsed && 'brand--collapsed')}
      onClick={onClick}
      type="button"
      title="bwSSH — go to workspace"
    >
      <span className="brand__mark">
        <BrandMark size={34} />
      </span>
      {!collapsed && (
        <span className="brand__type">
          <span className="brand__name">
            <span>bw</span>SSH
          </span>
          <span className="brand__by">by BitWise</span>
        </span>
      )}
    </button>
  )
}
