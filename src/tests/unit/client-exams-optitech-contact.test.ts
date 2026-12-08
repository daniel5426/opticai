import { expect, test, vi } from "vitest"

vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getExamsByClient: async () => ({
      data: [
        { id: 1, type: "exam", test_name: "OptiTech Glasses Exam" },
        { id: 2, type: "opticlens", test_name: "OptiTech Contact Lens Exam" },
        { id: 3, type: "exam", test_name: "OptiTech review" },
        { id: 4, type: "opticlens", test_name: "בדיקת עדשות" },
        { id: 5, type: "contact_fit", test_name: "התאמת עדשות מגע" },
      ],
    }),
  },
}))

import { getExamsByClientId } from "@/lib/db/exams-db"

test("the client's exam list shows OptiTech contact-lens exams as their own rows", async () => {
  expect((await getExamsByClientId(7, "exam")).map((exam) => exam.id)).toEqual([1, 2, 3, 5])
  // Other contact-lens exams keep to their own list.
  expect((await getExamsByClientId(7, "opticlens")).map((exam) => exam.id)).toEqual([2, 4])
})
