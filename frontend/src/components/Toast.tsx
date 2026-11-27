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
      <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-6" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl bg-surface px-4 py-3 shadow-[0_4px_16px_rgba(11,87,208,0.14)] animate-[toast-in_180ms_ease-out]"
          >
            {t.kind === 'success'
              ? <CheckCircle2 size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ok-fg" />
              : <XCircle size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-bad-fg" />}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">{t.title}</p>
              {t.message && <p className="mt-0.5 break-words text-sm text-muted">{t.message}</p>}
            </div>
            <button onClick={() => dismiss(t.id)} className="rounded-full p-1 text-muted transition hover:bg-ice" aria-label="Cerrar">
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
