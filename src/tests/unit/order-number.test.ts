import { expect, test } from "vitest"
import { orderNumber } from "@/lib/order-number"

test("an order goes by its clinic number, else its old system's number, else its id", () => {
  expect(orderNumber({ id: 9, order_data: { details: { order_number: "46208" } } } as any)).toBe("46208")
  expect(orderNumber({ id: 9, order_data: { legacy_source: { legacy_order_id: 45752 } } } as any)).toBe("45752")
  expect(orderNumber({ id: 9, order_number: "45752" } as any)).toBe("45752") // the orders list sends it computed
  expect(orderNumber({ id: 9, order_data: "{}" } as any)).toBe("9")
  expect(orderNumber(null)).toBe("")
})
