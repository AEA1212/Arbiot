interface BrandLogoProps {
  /** Height in px (width scales cleanly using the official 1217:400 aspect ratio). */
  height?: number
  /** Force a specific logo variant for surfaces with a fixed background (e.g. Obsidian hero). */
  surface?: 'auto' | 'dark' | 'light'
  className?: string
}

export default function BrandLogo({ height = 28, surface = 'auto', className = '' }: BrandLogoProps) {
  const width = Math.round((height * 1217) / 400)
  const modeClass =
    surface === 'dark' ? 'arbio-logo-force-dark' : surface === 'light' ? 'arbio-logo-force-light' : ''

  return (
    <span className={`arbio-logo-wrap ${modeClass} ${className}`.trim()}>
      <img
        src="/brand/arbio-logo-black.png"
        alt="Arbio"
        width={width}
        height={height}
        decoding="async"
        className="arbio-logo-img arbio-logo-light"
        style={{ height }}
      />
      <img
        src="/brand/arbio-logo-white.png"
        alt="Arbio"
        width={width}
        height={height}
        decoding="async"
        className="arbio-logo-img arbio-logo-dark"
        style={{ height }}
      />
    </span>
  )
}
