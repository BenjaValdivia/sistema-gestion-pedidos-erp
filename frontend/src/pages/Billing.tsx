import { useState } from 'react'
import { Receipt, RefreshCw } from 'lucide-react'
import { api } from '../api/client'
import type { InvoiceStatus } from '../api/types'
import { KpiCard } from '../components/KpiCard'
import { StatusBadge } from '../components/StatusBadge'
import { Button, Card, EmptyState, ErrorBanner, Mono, Segmented, SkeletonRows, Table, Td } from '../components/ui'
import type { Column } from '../components/ui'
import { compactMoney, dateShort, dateTime, money, num, shortId } from '../lib/format'
import { usePolling } from '../lib/usePolling'

type Filter = InvoiceStatus | 'ALL'

const COLUMNS: Column[] = [
  { label: 'Factura', width: 'w-[108px]' },
  { label: 'Orden', width: 'w-[88px]' },
  { label: 'Cliente', width: 'w-[96px]' },
  { label: 'Ítems', width: 'w-[15%]' },
  { label: 'Monto total', align: 'right', width: 'w-[116px]' },
  { label: 'Estado', width: 'w-[136px]' },
  { label: 'Detalle' },
  { label: 'Emitida', align: 'right', width: 'w-[116px]' },
]

export default function Billing() {
  const invoices = usePolling(api.listInvoices, 5_000)
  const [filter, setFilter] = useState<Filter>('ALL')
  const list = invoices.data ?? []
  const paid = list.filter((i) => i.status === 'PAID')
  const failed = list.filter((i) => i.status === 'FAILED')
  const billed = paid.reduce((a, i) => a + i.total_amount, 0)
  const visible = list.filter((i) => filter === 'ALL' || i.status === filter)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard label="Total facturado" loading={invoices.loading} value={compactMoney(billed)} title={money(billed)}
          detail={`${num(paid.length)} facturas pagadas`} />
        <KpiCard label="Pagos aprobados" loading={invoices.loading} value={num(paid.length)}
          detail={list.length ? `${Math.round((paid.length / list.length) * 100)}% de las facturas` : 'Sin facturas'} />
        <KpiCard label="Pagos rechazados" loading={invoices.loading} value={num(failed.length)}
          detail="Superan el límite de pago autorizado" />
      </div>

      <Card
        title="Comprobantes emitidos"
        subtitle="Facturas generadas para los pedidos con stock confirmado."
        actions={
          <Button variant="ghost" size="sm" icon={<RefreshCw size={14} strokeWidth={1.75} />} onClick={invoices.refresh}>
            Actualizar
          </Button>
        }
        toolbar={
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'ALL', label: 'Todas', count: list.length },
              { value: 'PAID', label: 'Pagadas', count: paid.length },
              { value: 'FAILED', label: 'Rechazadas', count: failed.length },
            ]}
          />
        }
        flush
      >
        {invoices.error && <div className="p-4 pb-0"><ErrorBanner message={`No se pudieron cargar las facturas: ${invoices.error}`} /></div>}
        <Table columns={COLUMNS} minWidth="min-w-[900px]">
          {invoices.loading ? (
            <SkeletonRows cols={COLUMNS.length} />
          ) : visible.length === 0 ? (
            <tr>
              <td colSpan={COLUMNS.length}>
                <EmptyState icon={<Receipt size={20} strokeWidth={1.5} />} title="No hay facturas en esta vista"
                  hint="Las facturas se emiten automáticamente al confirmarse el stock de un pedido." />
              </td>
            </tr>
          ) : (
            visible.map((inv) => {
              const itemsTitle = inv.items.map((it) => `${it.sku} × ${it.quantity}`).join('\n')
              const [first, ...rest] = inv.items
              return (
                <tr key={inv.invoice_id}>
                  <Td><Mono title={inv.invoice_id}>INV-{shortId(inv.invoice_id)}</Mono></Td>
                  <Td><Mono title={inv.order_id} className="text-muted">{shortId(inv.order_id)}</Mono></Td>
                  <Td className="truncate" title={inv.customer_id ?? undefined}>{inv.customer_id ?? '—'}</Td>
                  <Td className="truncate" title={itemsTitle}>
                    {first && <Mono>{first.sku} × {first.quantity}</Mono>}
                    {rest.length > 0 && <span className="ml-1.5 text-xs text-muted">+{rest.length} más</span>}
                  </Td>
                  <Td align="right" className="font-medium">{money(inv.total_amount)}</Td>
                  <Td><StatusBadge status={inv.status} /></Td>
                  <Td className={`truncate ${inv.failure_reason ? 'text-bad-fg' : 'text-muted'}`} title={inv.failure_reason ?? undefined}>
                    {inv.failure_reason ?? '—'}
                  </Td>
                  <Td align="right" className="whitespace-nowrap text-muted" title={dateTime(inv.created_at)}>{dateShort(inv.created_at)}</Td>
                </tr>
              )
            })
          )}
        </Table>
      </Card>
    </div>
  )
}
