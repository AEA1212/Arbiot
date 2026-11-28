/** Arbiot = Arbio + bot. The letters that spell "bot" carry the brand accent. */
export default function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`ark-logo ${className}`.trim()} aria-label="Arbiot">
      Ar<em>b</em>i<em>ot</em>
    </span>
  )
}
