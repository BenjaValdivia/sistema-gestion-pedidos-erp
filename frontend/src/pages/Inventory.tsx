import { useState } from 'react'
import type { FormEvent } from 'react'
import { Package, PackagePlus, RefreshCw } from 'lucide-react'
import { api } from '../api/client'
import type { ProductCreate } from '../api/types'
import { Meter } from '../components/Meter'
import { useToast } from '../components/Toast'
import { Button, Card, EmptyState, ErrorBanner, Field, ICON, Input, Mono, SkeletonRows, Table, Td } from '../components/ui'
import { money, num } from '../lib/format'
import { usePolling } from '../lib/usePolling'

const EMPTY: ProductCreate = { sku: '', name: '', warehouse_id: 'WH-SCL-01', available_stock: 10, unit_price: 0 }

export default function Inventory() {
  const toast = useToast()
  const products = usePolling(api.listProducts, 5_000)
  const [form, setForm] = useState<ProductCreate>(EMPTY)
  const [saving, setSaving] = useState(false)

  const set = <K extends keyof ProductCreate>(k: K, v: ProductCreate[K]) => setForm((f) => ({ ...f, [k]: v }))
  const exists = products.data?.some((p) => p.sku === form.sku.trim())

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!form.sku.trim() || !form.name.trim() || form.unit_price <= 0 || form.available_stock < 0) {
      toast({ kind: 'error', title: 'Datos incompletos', message: 'SKU, nombre, stock ≥ 0 y precio > 0 son obligatorios.' })
      return
    }
    setSaving(true)
    try {
      const p = await api.createProduct({ ...form, sku: form.sku.trim(), name: form.name.trim() })
      toast({
        kind: 'success',
        title: exists ? 'Stock repuesto' : 'Producto registrado',
        message: `${p.sku} · disponible ${num(p.available_stock)}`,
      })
      setForm(EMPTY)
      products.refresh()
    } catch (err) {
      toast({ kind: 'error', title: 'No se pudo guardar', message: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <Card title="Registrar o reabastecer producto" subtitle="Si el SKU ya existe, el stock indicado se suma al disponible y se actualizan nombre y precio.">
        <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-[1fr_1.5fr_1fr_0.8fr_1fr_auto] xl:items-end">
          <Field label="SKU"><Input value={form.sku} onChange={(e) => set('sku', e.target.value.toUpperCase())} placeholder="LAP-PRO-16" className="font-mono" /></Field>
          <Field label="Nombre"><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Notebook Pro 16" /></Field>
          <Field label="Bodega"><Input value={form.warehouse_id} onChange={(e) => set('warehouse_id', e.target.value)} className="font-mono" /></Field>
          <Field label={exists ? 'Stock a sumar' : 'Stock inicial'}>
            <Input type="number" min={0} value={form.available_stock} onChange={(e) => set('available_stock', Number(e.target.value))} />
          </Field>
          <Field label="Precio unitario (CLP)">
            <Input type="number" min={1} step="any" value={form.unit_price || ''} onChange={(e) => set('unit_price', Number(e.target.value))} placeholder="850000" />
          </Field>
          <Button type="submit" loading={saving} icon={<PackagePlus {...ICON} />} className="sm:col-span-2 xl:col-span-1">
            {exists ? 'Reabastecer' : 'Registrar producto'}
          </Button>
        </form>
      </Card>

      <Card
        title="Stock por producto"
        subtitle="La barra muestra la disponibilidad: stock disponible sobre el total (disponible + reservado)"
        actions={<Button variant="ghost" icon={<RefreshCw size={16} strokeWidth={1.75} />} onClick={products.refresh}>Refrescar</Button>}
      >
        {products.error && <div className="mb-4"><ErrorBanner message={`Inventory service: ${products.error}`} /></div>}
        <Table head={['SKU', 'Producto', 'Bodega', 'Precio', 'Disponible', 'Reservado', 'Disponibilidad']}>
          {products.loading ? (
            <SkeletonRows cols={7} />
          ) : !products.data?.length ? (
            <tr><td colSpan={7}><EmptyState icon={<Package {...ICON} />} title="Catálogo vacío" hint="Registra tu primer producto con el formulario." /></td></tr>
          ) : (
            [...products.data].sort((a, b) => a.sku.localeCompare(b.sku)).map((p) => {
              const total = p.available_stock + p.reserved_stock
              const pct = total > 0 ? Math.round((p.available_stock / total) * 100) : 0
              const out = p.available_stock === 0
              return (
                <tr key={p.sku}>
                  <Td><Mono>{p.sku}</Mono></Td>
                  <Td>{p.name}</Td>
                  <Td><Mono>{p.warehouse_id}</Mono></Td>
                  <Td><Mono>{money(p.unit_price)}</Mono></Td>
                  <Td><Mono>{num(p.available_stock)}</Mono></Td>
                  <Td><Mono>{num(p.reserved_stock)}</Mono></Td>
                  <Td className="min-w-[180px]">
                    <div className="flex items-center gap-3">
                      <Meter value={p.available_stock} max={total} tone={out ? 'danger' : 'accent'} label={`${p.sku}: ${pct}% disponible`} />
                      <span className={`w-16 shrink-0 text-right text-xs tabular-nums ${out ? 'font-semibold text-bad-fg' : 'text-muted'}`}>
                        {out ? 'Sin stock' : `${pct}%`}
                      </span>
                    </div>
                  </Td>
                </tr>
              )
            })
          )}
        </Table>
      </Card>
    </div>
  )
}
