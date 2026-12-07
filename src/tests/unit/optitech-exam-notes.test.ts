import { expect, test } from "vitest"
import { withOptitechNotesUnlabeled } from "@/lib/optitech-exam-notes"

const glasses = { test_name: "OptiTech Glasses Exam" }

test("drops the import's English Comments label from an OptiTech exam's notes", () => {
  const data = { "notes-notes-1": { card_instance_id: "notes-1", note: "Comments: מעוניינת בעמ קשה.\n23.8.20 Comments: נשאר" }, "final-prescription": { r_sph: 1 } }
  const stored = JSON.parse(JSON.stringify(data))
  expect(withOptitechNotesUnlabeled(glasses, data)).toEqual({
    "notes-notes-1": { card_instance_id: "notes-1", note: "מעוניינת בעמ קשה.\n23.8.20 Comments: נשאר" },
    "final-prescription": { r_sph: 1 },
  })
  expect(data).toEqual(stored)
})

test("leaves other notes and other exams alone", () => {
  const plain = { "notes-notes-1": { note: "NPC: 8" } }
  expect(withOptitechNotesUnlabeled(glasses, plain)).toBe(plain)
  const native = { notes: { note: "Comments: x" } }
  expect(withOptitechNotesUnlabeled({ test_name: "בדיקה" }, native)).toBe(native)
})
