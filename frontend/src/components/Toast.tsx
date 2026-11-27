import { createContext, useCallback, useContext, useState } from 'react'
import type { ReactNode } from 'react'
import { CheckCircle2, X, XCircle } from 'lucide-react'

type ToastKind = 'success' | 'error'
interface ToastItem { id: number; kind: ToastKind; title: string; message?: string }

const ToastContext = createContext<(t: Omit<ToastItem, 'id'>) => void>(() => {})

export const useToast = () => useContext(ToastContext)

let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), [])

  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = nextId++
    setToasts((ts) => [...ts, { ...t, id }])
    window.setTimeout(() => dismiss(id), 4500)
  }, [dismiss])

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border border-line bg-surface px-3.5 py-3 shadow-[0_4px_12px_rgba(15,23,42,0.08)] animate-[toast-in_150ms_ease-out]"
          >
            {t.kind === 'success'
              ? <CheckCircle2 size={16} strokeWidth={2} className="mt-0.5 shrink-0 text-ok-fg" />
              : <XCircle size={16} strokeWidth={2} className="mt-0.5 shrink-0 text-bad-fg" />}
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink">{t.title}</p>
              {t.message && <p className="mt-0.5 break-words text-[13px] text-muted">{t.message}</p>}
            </div>
            <button onClick={() => dismiss(t.id)} className="rounded p-0.5 text-muted transition-colors hover:bg-subtle" aria-label="Cerrar">
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
