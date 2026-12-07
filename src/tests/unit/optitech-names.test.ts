import { expect, test } from "vitest"
import i18n from "@/localization/i18n"
import { importedExamName, importedOrderName } from "@/lib/opticplus-cards"

test("OptiTech exam and order names show in Hebrew", async () => {
  await i18n.changeLanguage("he")
  const t = i18n.t.bind(i18n)
  expect(importedExamName(t, "OptiTech Glasses Exam")).toBe("בדיקת משקפיים")
  expect(importedExamName(t, "OptiTech Contact Lens Exam")).toBe("בדיקת עדשות מגע")
  expect(importedExamName(t, "OptiTech review")).toBe("ביקורת")
  expect(importedExamName(t, "OptiTech clinical-health")).toBe("אבחון")
  expect(importedExamName(t, "OptiTech vision")).toBe("תפקודי ראייה")
  expect(importedOrderName(t, "glasses")).toBe("הזמנת משקפיים")
  // Other names stay as written.
  expect(importedExamName(t, "בדיקה שנתית")).toBe("בדיקה שנתית")
  expect(importedOrderName(t, "מרחק")).toBe("מרחק")
})

test("and in the app's other languages", async () => {
  await i18n.changeLanguage("en")
  expect(importedExamName(i18n.t.bind(i18n), "OptiTech Glasses Exam")).toBe("Glasses exam")
  await i18n.changeLanguage("he")
})
