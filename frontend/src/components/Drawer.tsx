import { useEffect, useId } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

/**
 * Slide-over drawer (panel lateral derecho). Si recibe `onSubmit`, el cuerpo y el
 * pie forman un único <form>, de modo que el botón submit del pie envía el formulario.
 */
export function Drawer({ open, onClose, title, description, children, footer, onSubmit }: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void
}) {
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [open, onClose])

  if (!open) return null

  const content = (
    <>
      <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
      {footer && <div className="flex items-center justify-end gap-2 border-t border-line bg-canvas px-5 py-3">{footer}</div>}
    </>
  )

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-slate-900/25 animate-[fade-in_150ms_ease-out]" onClick={onClose} aria-hidden />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-y-0 right-0 flex w-full max-w-[440px] flex-col border-l border-line bg-surface animate-[drawer-in_180ms_ease-out]"
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-5">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-sm font-semibold text-ink">{title}</h2>
          </div>
          <button onClick={onClose} className="rounded-md p-1.5 text-muted transition-colors hover:bg-subtle hover:text-ink" aria-label="Cerrar panel">
            <X size={16} strokeWidth={1.75} />
          </button>
        </header>
        {description && <p className="border-b border-line bg-canvas px-5 py-3 text-[13px] text-muted">{description}</p>}
        {onSubmit ? (
          <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
            {content}
          </form>
        ) : (
          content
        )}
      </aside>
    </div>,
    document.body,
  )
}
