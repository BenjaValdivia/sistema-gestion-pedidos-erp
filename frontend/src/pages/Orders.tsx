import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, RefreshCw, ShoppingCart, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import type { OrderStatus } from '../api/types'
import { StatusBadge } from '../components/StatusBadge'
import { useToast } from '../components/Toast'
import { Button, Card, EmptyState, ErrorBanner, Field, ICON, Input, Mono, Select, SkeletonRows, Table, Td } from '../components/ui'
import { dateTime, money, shortId } from '../lib/format'
import { usePolling } from '../lib/usePolling'

interface Line { sku: string; quantity: number }

const FILTERS: { key: OrderStatus | 'ALL'; label: string }[] = [
  { key: 'ALL', label: 'Todas' },
  { key: 'PENDING', label: 'Pendientes' },
  { key: 'STOCK_RESERVED', label: 'Stock reservado' },
  { key: 'CONFIRMED', label: 'Confirmadas' },
  { key: 'CANCELLED', label: 'Canceladas' },
]

export default function Orders() {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const orders = usePolling(api.listOrders, 3_000)
  const products = usePolling(api.listProducts, 10_000)
  const [filter, setFilter] = useState<OrderStatus | 'ALL'>('ALL')

  const [customer, setCustomer] = useState('CUST-001')
  const [lines, setLines] = useState<Line[]>([{ sku: '', quantity: 1 }])
  const [submitting, setSubmitting] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)
  const customerRef = useRef<HTMLInputElement>(null)

  // "Nueva orden" desde el topbar: enfocar el formulario
  useEffect(() => {
    if (params.get('new')) {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      customerRef.current?.focus()
      setParams({}, { replace: true })
    }
  }, [params, setParams])

  // Preseleccionar el primer producto disponible cuando carga el catálogo
  useEffect(() => {
    if (products.data?.length && lines.length === 1 && !lines[0].sku) {
      setLines([{ sku: products.data[0].sku, quantity: 1 }])
    }
  }, [products.data]) // solo al cambiar el catálogo

  const productMap = useMemo(() => new Map(products.data?.map((p) => [p.sku, p]) ?? []), [products.data])

  const estimate = lines.reduce((acc, l) => acc + (productMap.get(l.sku)?.unit_price ?? 0) * (l.quantity || 0), 0)

  const updateLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const items = lines.filter((l) => l.sku && l.quantity > 0)
    if (!customer.trim() || items.length === 0) {
      toast({ kind: 'error', title: 'Orden incompleta', message: 'Indica un cliente y al menos un producto con cantidad mayor a 0.' })
      return
    }
    setSubmitting(true)
    try {
      const o = await api.createOrder({ customer_id: customer.trim(), items })
      toast({ kind: 'success', title: 'Orden creada', message: `${shortId(o.order_id)} · en estado PENDING, la Saga la procesará en segundos.` })
      setLines([{ sku: products.data?.[0]?.sku ?? '', quantity: 1 }])
      orders.refresh()
    } catch (err) {
      toast({ kind: 'error', title: 'No se pudo crear la orden', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSubmitting(false)
    }
  }

  const visible = (orders.data ?? []).filter((o) => filter === 'ALL' || o.status === filter)
  const counts = (orders.data ?? []).reduce<Record<string, number>>((acc, o) => ({ ...acc, [o.status]: (acc[o.status] ?? 0) + 1 }), {})

  return (
    <div className="space-y-6">
      <div ref={formRef} className="scroll-mt-28">
        <Card title="Nueva orden de compra" subtitle="Se publica ORDER_CREATED vía Outbox; inventario y facturación responden por Kafka.">
          <form onSubmit={submit} className="space-y-5">
            <div className="max-w-xs">
              <Field label="Cliente">
                <Input ref={customerRef} value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="CUST-001" />
              </Field>
            </div>

            <div className="space-y-3">
              {lines.map((l, i) => {
                const p = productMap.get(l.sku)
                return (
                  <div key={i} className="grid grid-cols-[1fr_96px_40px] items-end gap-3 sm:grid-cols-[minmax(0,420px)_120px_40px]">
                    <Field label={i === 0 ? 'Producto' : ''}>
                      <Select value={l.sku} onChange={(e) => updateLine(i, { sku: e.target.value })} disabled={!products.data?.length}>
                        {!products.data?.length && <option value="">Sin productos en catálogo</option>}
                        {products.data?.map((prod) => (
                          <option key={prod.sku} value={prod.sku}>
                            {prod.sku} — {prod.name} (disp. {prod.available_stock})
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={i === 0 ? 'Cantidad' : ''}>
                      <Input
                        type="number" min={1} value={l.quantity}
                        onChange={(e) => updateLine(i, { quantity: Number(e.target.value) })}
                        className={p && l.quantity > p.available_stock ? 'border-bad-fg/40' : ''}
                      />
                    </Field>
                    <Button
                      type="button" variant="ghost" className="h-[42px] px-0"
                      onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((_, j) => j !== i) : ls))}
                      disabled={lines.length === 1} aria-label="Quitar línea"
                      icon={<Trash2 size={16} strokeWidth={1.75} />}
                    />
                  </div>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-5">
              <Button type="button" variant="secondary" icon={<Plus {...ICON} />} onClick={() => setLines((ls) => [...ls, { sku: products.data?.[0]?.sku ?? '', quantity: 1 }])}>
                Agregar producto
              </Button>
              <div className="flex items-center gap-4">
                <span className="text-sm text-muted">
                  Estimado <span className="font-mono font-medium text-ink tabular-nums">{money(estimate)}</span>
                </span>
                <Button type="submit" loading={submitting} icon={<ShoppingCart {...ICON} />}>Crear orden</Button>
              </div>
            </div>
          </form>
        </Card>
      </div>

      <Card
        title="Órdenes"
        subtitle="Actualización automática cada 3 segundos"
        actions={<Button variant="ghost" icon={<RefreshCw size={16} strokeWidth={1.75} />} onClick={orders.refresh}>Refrescar</Button>}
      >
        <div className="mb-4 flex flex-wrap gap-2">
          {FILTERS.map((f) => {
            const n = f.key === 'ALL' ? orders.data?.length ?? 0 : counts[f.key] ?? 0
            return (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${filter === f.key ? 'bg-celeste text-sapphire' : 'bg-ice text-muted hover:text-ink'}`}
              >
                {f.label} <span className="tabular-nums opacity-70">{n}</span>
              </button>
            )
          })}
        </div>
        {orders.error && <div className="mb-4"><ErrorBanner message={`Order service: ${orders.error}`} /></div>}
        <Table head={['Orden', 'Cliente', 'Ítems', 'Total', 'Estado', 'Detalle', 'Creada']}>
          {orders.loading ? (
            <SkeletonRows cols={7} />
          ) : visible.length === 0 ? (
            <tr><td colSpan={7}><EmptyState icon={<ShoppingCart {...ICON} />} title="No hay órdenes en esta vista" hint="Crea una orden con el formulario de arriba." /></td></tr>
          ) : (
            visible.map((o) => (
              <tr key={o.order_id}>
                <Td><Mono title={o.order_id}>{shortId(o.order_id)}</Mono></Td>
                <Td className="whitespace-nowrap">{o.customer_id}</Td>
                <Td>
                  <div className="flex flex-col gap-0.5">
                    {o.items.map((it) => (
                      <Mono key={it.sku}>{it.sku} × {it.quantity}</Mono>
                    ))}
                  </div>
                </Td>
                <Td><Mono>{money(o.total_amount)}</Mono></Td>
                <Td><StatusBadge status={o.status} /></Td>
                <Td className="max-w-[260px] text-xs text-muted">
                  {o.failure_reason ?? (o.invoice_id ? <Mono title={o.invoice_id}>INV {shortId(o.invoice_id)}</Mono> : '—')}
                </Td>
                <Td className="whitespace-nowrap text-xs text-muted">{dateTime(o.created_at)}</Td>
              </tr>
            ))
          )}
        </Table>
      </Card>
    </div>
  )
}
