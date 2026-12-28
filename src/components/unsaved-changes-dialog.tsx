import React, { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { CustomModal } from "@/components/ui/custom-modal"

interface UnsavedChangesDialogProps {
  open: boolean
  onConfirm: () => void | Promise<void>
  onCancel: () => void
}

export function UnsavedChangesDialog({ open, onConfirm, onCancel }: UnsavedChangesDialogProps) {
  // Ignore repeat clicks while leaving is still running.
  const leavingRef = useRef(false)
  const [leaving, setLeaving] = useState(false)

  const leave = async () => {
    if (leavingRef.current) return
    leavingRef.current = true
    setLeaving(true)
    try {
      await onConfirm()
    } finally {
      leavingRef.current = false
      setLeaving(false)
    }
  }

  return (
    <CustomModal
      isOpen={open}
      onClose={onCancel}
      title="שינויים שלא נשמרו"
      description="אם תעזוב עכשיו השינויים שביצעת יימחקו."
      showCloseButton={false}
    >
      {/* Staying is the safe choice, so it is the highlighted one. */}
      <div className="flex justify-center gap-2 pt-4 pb-1">
        <Button variant="outline" onClick={() => void leave()} disabled={leaving}>עזיבה ללא שמירה</Button>
        <Button onClick={onCancel} disabled={leaving}>המשך עריכה</Button>
      </div>
    </CustomModal>
  )
}
