'use client'

import { useLayoutEffect, useRef } from 'react'

/**
 * Every overlay goes through the native <dialog>: showModal() supplies the
 * focus trap, Escape, an inert page behind it, focus return to the trigger, and
 * the top layer (so no floating button can paint over it).
 */
export default function Modal({
  label,
  onClose,
  className = '',
  children,
}: {
  label: string
  onClose: () => void
  className?: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  // Layout effect: its cleanup runs while the node is still in the document,
  // which close() needs in order to hand focus back to the trigger.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    // Start on the first field, except on touch where that would pop the keyboard
    // open. Naming the button keeps focus off the scrollable panel itself.
    const field =
      window.matchMedia('(pointer: fine)').matches &&
      dialog.querySelector<HTMLElement>('form input')
    const target = field || dialog.querySelector<HTMLElement>('button')
    target?.focus()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={`modal-backdrop ${className}`}
      onClose={(event) => {
        // StrictMode's remount also emits a close event; ignore it while open.
        if (!event.currentTarget.open) onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}
