export type OrderStatus = 'PENDING' | 'STOCK_RESERVED' | 'CONFIRMED' | 'CANCELLED'
export type InvoiceStatus = 'PAID' | 'FAILED'

export interface Product {
  sku: string
  name: string
  warehouse_id: string
  available_stock: number
  reserved_stock: number
  unit_price: number
  version: number
  updated_at: string | null
}

export interface ProductCreate {
  sku: string
  name: string
  warehouse_id: string
  available_stock: number
  unit_price: number
}

export interface OrderItem {
  sku: string
  quantity: number
  unit_price: number | null
}

export interface Order {
  order_id: string
  customer_id: string
  status: OrderStatus
  total_amount: number | null
  invoice_id: string | null
  failure_reason: string | null
  created_at: string
  updated_at: string | null
  items: OrderItem[]
}

export interface OrderCreate {
  customer_id: string
  items: { sku: string; quantity: number }[]
}

export interface Invoice {
  invoice_id: string
  order_id: string
  customer_id: string | null
  items: { sku: string; quantity: number; unit_price: number; subtotal: number }[]
  total_amount: number
  status: InvoiceStatus
  failure_reason: string | null
  created_at: string
}

export interface EtlRun {
  run_id: string
  status: string
  started_at: string
  finished_at: string
  duration_ms: number
  bronze: {
    bronze_objects: number
    valid_events: number
    rejected_events: number
    rejected_reasons: Record<string, number>
    duplicates_removed: number
  }
  silver: Record<string, number>
  gold: Record<string, number>
  product_master_source: string
}

export interface EtlStatus {
  running: boolean
  last_run: EtlRun | null
}

export interface LayerStats {
  bucket: string
  objects?: number
  bytes?: number
  groups?: Record<string, { objects: number; bytes: number; last_modified: string | null }>
  error?: string
}

export type LakeStats = Record<'bronze' | 'silver' | 'gold', LayerStats>

export interface SinkHealth {
  status: string
  service: string
  sink: { ingested: number; invalid: number; last_ingested_at: string | null; connected: boolean }
  etl_running: boolean
}

export interface TopProduct {
  sku: string
  product_name: string | null
  revenue: number
  units: number
  orders: number
}

export type AnalyticsSummary =
  | { available: false }
  | {
      available: true
      as_of: string
      total_sales: number
      total_orders: number
      confirmed_orders: number
      cancelled_orders: number
      in_progress_orders: number
      avg_ticket: number | null
      top_products: TopProduct[]
    }
