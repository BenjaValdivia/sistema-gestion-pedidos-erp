import { CheckCircle2, Receipt, RefreshCw, XCircle } from 'lucide-react'
import { api } from '../api/client'
import { KpiCard } from '../components/KpiCard'
import { StatusBadge } from '../components/StatusBadge'
import { Button, Card, EmptyState, ErrorBanner, ICON, Mono, SkeletonRows, Table, Td } from '../components/ui'
import { compactMoney, dateTime, money, num, shortId } from '../lib/format'
import { usePolling } from '../lib/usePolling'

export default function Billing() {
  const invoices = usePolling(api.listInvoices, 5_000)
  const list = invoices.data ?? []
  const paid = list.filter((i) => i.status === 'PAID')
  const failed = list.filter((i) => i.status === 'FAILED')
  const billed = paid.reduce((a, i) => a + i.total_amount, 0)

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Total facturado" icon={<Receipt {...ICON} />} loading={invoices.loading}
          value={compactMoney(billed)} title={money(billed)} detail={`${num(paid.length)} facturas pagadas`} />
        <KpiCard label="Pagos aprobados" icon={<CheckCircle2 {...ICON} />} loading={invoices.loading}
          value={num(paid.length)} detail={list.length ? `${Math.round((paid.length / list.length) * 100)}% del total` : 'Sin facturas'} />
        <KpiCard label="Pagos rechazados" icon={<XCircle {...ICON} />} loading={invoices.loading}
          value={num(failed.length)} detail="Superan el límite de pago configurado" />
      </div>

      <Card
        title="Comprobantes emitidos"
        subtitle="Generados por billing-service al recibir STOCK_RESERVED"
        actions={<Button variant="ghost" icon={<RefreshCw size={16} strokeWidth={1.75} />} onClick={invoices.refresh}>Refrescar</Button>}
      >
        {invoices.error && <div className="mb-4"><ErrorBanner message={`Billing service: ${invoices.error}`} /></div>}
        <Table head={['Factura', 'Orden', 'Cliente', 'Ítems', 'Monto total', 'Estado', 'Detalle', 'Emitida']}>
          {invoices.loading ? (
            <SkeletonRows cols={8} />
          ) : list.length === 0 ? (
            <tr><td colSpan={8}><EmptyState icon={<Receipt {...ICON} />} title="Aún no hay facturas" hint="Las facturas aparecen cuando una orden obtiene stock reservado." /></td></tr>
          ) : (
            list.map((inv) => (
              <tr key={inv.invoice_id}>
                <Td><Mono title={inv.invoice_id}>INV-{shortId(inv.invoice_id)}</Mono></Td>
                <Td><Mono title={inv.order_id}>{shortId(inv.order_id)}</Mono></Td>
                <Td className="whitespace-nowrap">{inv.customer_id ?? '—'}</Td>
                <Td>
                  <div className="flex flex-col gap-0.5">
                    {inv.items.map((it) => <Mono key={it.sku}>{it.sku} × {it.quantity}</Mono>)}
                  </div>
                </Td>
                <Td><Mono>{money(inv.total_amount)}</Mono></Td>
                <Td><StatusBadge status={inv.status} /></Td>
                <Td className="max-w-[260px] text-xs text-muted">{inv.failure_reason ?? '—'}</Td>
                <Td className="whitespace-nowrap text-xs text-muted">{dateTime(inv.created_at)}</Td>
              </tr>
            ))
          )}
        </Table>
      </Card>
    </div>
  )
}
