import { CheckCircle2, Circle, PackageCheck, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

type Tone = 'ok' | 'info' | 'neutral' | 'bad'

const STATUS: Record<string, { label: string; tone: Tone; icon: LucideIcon }> = {
  CONFIRMED: { label: 'Confirmada', tone: 'ok', icon: CheckCircle2 },
  PAID: { label: 'Pagada', tone: 'ok', icon: CheckCircle2 },
  PENDING: { label: 'Pendiente', tone: 'neutral', icon: Circle },
  STOCK_RESERVED: { label: 'Stock reservado', tone: 'info', icon: PackageCheck },
  CANCELLED: { label: 'Cancelada', tone: 'bad', icon: XCircle },
  STOCK_REJECTED: { label: 'Sin stock', tone: 'bad', icon: XCircle },
  FAILED: { label: 'Pago rechazado', tone: 'bad', icon: XCircle },
}

const TONES: Record<Tone, string> = {
  ok: 'bg-ok-bg text-ok-fg',
  info: 'bg-info-bg text-info-fg',
  neutral: 'bg-neutral-bg text-neutral-fg',
  bad: 'bg-bad-bg text-bad-fg',
}

/** Badge de estado: único elemento con forma de píldora. Color + ícono + texto. */
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'neutral' as Tone, icon: Circle }
  const Icon = s.icon
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONES[s.tone]}`}>
      <Icon size={12} strokeWidth={2} aria-hidden />
      {s.label}
    </span>
  )
}
