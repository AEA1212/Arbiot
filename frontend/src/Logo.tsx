/** Arbiot = Arbio + bot. The letters that spell "bot" are green. */
export default function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`logo ${className}`} aria-label="Arbiot">
      Ar<em>b</em>i<em>ot</em>
    </span>
  )
}
