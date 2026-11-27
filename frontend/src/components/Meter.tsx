/**
 * Meter: una proporción contra su total. Track en un paso claro de la misma rampa;
 * la severidad cambia el color del relleno.
 */
export function Meter({ value, max, tone = 'accent', label }: {
  value: number
  max: number
  tone?: 'accent' | 'danger'
  label: string
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  const fill = tone === 'danger' ? 'bg-bad-fg' : 'bg-accent'
  const track = tone === 'danger' ? 'bg-bad-bg' : 'bg-accent-soft'
  return (
    <div
      className={`h-1.5 w-full overflow-hidden rounded-sm ${track}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label={label}
      title={label}
    >
      <div className={`h-full rounded-sm ${fill} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
    </div>
  )
}
