import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog"

afterEach(cleanup)

test("continuing to edit is the highlighted button, after the plain one that leaves", () => {
  const onConfirm = vi.fn(), onCancel = vi.fn()
  render(<UnsavedChangesDialog open onConfirm={onConfirm} onCancel={onCancel} />)
  const [leave, stay] = screen.getAllByRole("button")
  expect(leave).toHaveTextContent("עזיבה ללא שמירה")
  expect(leave).not.toHaveClass("bg-primary")
  expect(stay).toHaveTextContent("המשך עריכה")
  expect(stay).toHaveClass("bg-primary")
  fireEvent.click(stay)
  expect(onCancel).toHaveBeenCalledOnce()
  expect(onConfirm).not.toHaveBeenCalled()
  fireEvent.click(leave)
  expect(onConfirm).toHaveBeenCalledOnce()
})
