import { CheckCircle2, Clock, PackageCheck, XCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

type Tone = 'ok' | 'info' | 'bad'

const STATUS: Record<string, { label: string; tone: Tone; icon: LucideIcon }> = {
  CONFIRMED: { label: 'Confirmada', tone: 'ok', icon: CheckCircle2 },
  PAID: { label: 'Pagada', tone: 'ok', icon: CheckCircle2 },
  PENDING: { label: 'Pendiente', tone: 'info', icon: Clock },
  STOCK_RESERVED: { label: 'Stock reservado', tone: 'info', icon: PackageCheck },
  CANCELLED: { label: 'Cancelada', tone: 'bad', icon: XCircle },
  STOCK_REJECTED: { label: 'Stock rechazado', tone: 'bad', icon: XCircle },
  FAILED: { label: 'Pago fallido', tone: 'bad', icon: XCircle },
}

const TONES: Record<Tone, string> = {
  ok: 'bg-ok-bg text-ok-fg',
  info: 'bg-info-bg text-info-fg',
  bad: 'bg-bad-bg text-bad-fg',
}

/** Badge de estado de la Saga: color + ícono + texto (nunca solo color). */
export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: 'info' as Tone, icon: Clock }
  const Icon = s.icon
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${TONES[s.tone]}`}>
      <Icon size={14} strokeWidth={2} aria-hidden />
      {s.label}
    </span>
  )
}

export const STATUS_LABELS = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label]))
