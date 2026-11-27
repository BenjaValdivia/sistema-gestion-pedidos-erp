/**
 * Meter: una proporción contra su total. El track es un paso más claro de la misma
 * rampa (celeste sobre azul); la severidad cambia el color del relleno.
 */
export function Meter({ value, max, tone = 'accent', label }: {
  value: number
  max: number
  tone?: 'accent' | 'danger'
  label: string
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0
  const fill = tone === 'danger' ? 'bg-bad-fg' : 'bg-skyglow'
  const track = tone === 'danger' ? 'bg-bad-bg' : 'bg-celeste/60'
  return (
    <div
      className={`h-2 w-full overflow-hidden rounded-full ${track}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label={label}
      title={label}
    >
      <div className={`h-full rounded-full ${fill} transition-[width] duration-500`} style={{ width: `${pct}%` }} />
    </div>
  )
}
