import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18n from "@/localization/i18n";
import { AddEntryMenu } from "@/components/order-groups/AddEntryMenu";

const fixture = vi.hoisted(() => ({ orders: vi.fn(), exams: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/db/orders-db", () => ({ getOrdersByClientId: fixture.orders }));
vi.mock("@/lib/db/exams-db", () => ({ getExamsByClientId: fixture.exams, getExamPageData: fixture.page }));
vi.mock("@/lib/db/clients-db", () => ({ getClientById: async (id: number) => ({ id, first_name: "Dana", last_name: "Levi" }) }));
vi.mock("@/components/ClientSelectModal", () => ({ ClientSelectModal: ({ isOpen, onClientSelect }: any) =>
  isOpen ? <button onClick={() => onClientSelect(42)}>Choose client</button> : null }));

const glasses = (id: number, order_date: string, prescription: object) => ({ id, client_id: 7, order_date, type: "x", order_data: { "final-prescription": prescription } });
const contact = (id: number, order_date: string, prescription: object) => ({ id, client_id: 7, order_date, type: "x", __contact: true, order_data: { "contact-lens-exam": prescription } });
const client = { id: 7, first_name: "Noa", last_name: "Cohen" } as any;
const draft = { kind: "regular", order: glasses(11, "2026-12-20", { r_sph: -2.75 }) } as any;
const onAdd = vi.fn();
const mount = (onScreen: any = draft) => render(<QueryClientProvider client={new QueryClient()}>
  <AddEntryMenu client={client} getOnScreen={() => onScreen} disabled={false} direction={i18n.language === "he" ? "rtl" : "ltr"} onAdd={onAdd} />
</QueryClientProvider>);
const item = (key: string) => screen.findByRole("menuitem", { name: new RegExp(`^${i18n.t(key).replace(/[.…()]/g, ".")}`) });
const ready = async (key: string) => { const row = await item(key); await waitFor(() => expect(row).not.toHaveAttribute("data-disabled")); return row; };
const openMenu = async () => { const user = userEvent.setup(); await user.click(screen.getByRole("button", { name: i18n.t("orderGroupAddOrder") })); return user; };

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage("he");
  fixture.orders.mockResolvedValue([glasses(11, "2026-12-20", { r_sph: -2.5 }), glasses(10, "2026-03-04", { r_sph: -2 }), contact(21, "2026-02-01", { r_sph: -1.5 })]);
  fixture.exams.mockResolvedValue([{ id: 31, exam_date: "2026-01-05" }, { id: 32, exam_date: "2026-12-01" }]);
  fixture.page.mockImplementation(async (id: number) => ({ instances: [{ exam_data: { "final-prescription": { r_sph: id === 32 ? -3 : -1 }, ...(id === 31 ? { "contact-lens-exam": { r_sph: -1.25 } } : {}) } }] }));
});
afterEach(cleanup);

describe.each(["he", "en", "fr"])("the plus of an order group in %s", (locale) => {
  beforeEach(async () => { await i18n.changeLanguage(locale); });

  it("offers the order on screen first, one click after the plus, with its unsaved values", async () => {
    mount();
    const user = await openMenu();
    const row = await item("orderAdd.thisOrder");
    expect(screen.getAllByRole("menuitem")[0]).toBe(row);
    expect(row).toHaveTextContent("R −2.75");
    await user.click(row);
    expect(onAdd).toHaveBeenCalledExactlyOnceWith("regular", client, { type: "order-prescription", order: draft.order });
  });

  it("offers the latest exam and the previous order with their dates, and an empty order", async () => {
    mount();
    const user = await openMenu();
    const exam = await ready("orderAdd.fromExam");
    expect(exam).toHaveTextContent("01/12/2026");
    // The latest order is the one on screen, so the one before it is offered.
    const order = await ready("orderAdd.previousOrder");
    expect(order).toHaveTextContent("04/03/2026");
    // The newest exam has the prescription, so no older one is read.
    expect(fixture.page).toHaveBeenCalledTimes(1);
    await user.click(exam);
    expect(onAdd).toHaveBeenLastCalledWith("regular", client, { type: "exam", id: 32 });
    await openMenu();
    await user.click(await ready("orderAdd.previousOrder"));
    expect(onAdd.mock.lastCall![2]).toMatchObject({ type: "order-prescription", order: { id: 10 } });
    await openMenu();
    await user.click(await item("orderAdd.empty"));
    expect(onAdd).toHaveBeenLastCalledWith("regular", client, undefined);
  });

  it("offers contact lenses with their own sources, and products with none", async () => {
    mount();
    const user = await openMenu();
    const trigger = await item("orderGroupContact");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: locale === "he" ? "ArrowLeft" : "ArrowRight" });
    await waitFor(() => expect(screen.getAllByRole("menu")).toHaveLength(2));
    const submenu = screen.getAllByRole("menu")[1];
    // The newest exam has no contact lens prescription; the older one does.
    await waitFor(() => expect(submenu).toHaveTextContent("05/01/2026"));
    expect(submenu).toHaveTextContent("01/02/2026");
    expect(submenu).not.toHaveTextContent(i18n.t("orderAdd.thisOrder"));
    const rows = Array.from(submenu.querySelectorAll('[role="menuitem"]'));
    fireEvent.click(rows[0]);
    expect(onAdd).toHaveBeenLastCalledWith("contact", client, { type: "exam", id: 31 });
    await openMenu();
    await user.click(await item("orderGroupProducts"));
    expect(onAdd).toHaveBeenLastCalledWith("products", client);
  });
});

it("opens on contact lenses beside a contact lens order", async () => {
  mount({ kind: "contact", order: contact(21, "2026-02-01", { r_sph: -1.5 }) });
  const user = await openMenu();
  await user.click(await item("orderAdd.thisOrder"));
  expect(onAdd.mock.lastCall!.slice(0, 2)).toEqual(["contact", client]);
});

it("beside a products order it starts from the latest exam", async () => {
  mount(null);
  await openMenu();
  await ready("orderAdd.fromExam");
  expect(screen.queryByText(i18n.t("orderAdd.thisOrder"))).toBeNull();
  expect(await ready("orderAdd.fromOrder")).toHaveTextContent("20/12/2026");
});

it("shows another client's own sources after that client is chosen", async () => {
  mount();
  const user = await openMenu();
  await user.click(await item("orderAdd.otherClient"));
  await user.click(await screen.findByText("Choose client"));
  const exam = await ready("orderAdd.fromExam");
  expect(fixture.exams).toHaveBeenLastCalledWith(42);
  expect(screen.queryByText(i18n.t("orderAdd.thisOrder"))).toBeNull();
  await user.click(exam);
  expect(onAdd).toHaveBeenLastCalledWith("regular", expect.objectContaining({ id: 42 }), { type: "exam", id: 32 });
});

it("still adds an empty order when nothing could be read", async () => {
  fixture.orders.mockRejectedValue(new Error("offline"));
  fixture.exams.mockRejectedValue(new Error("offline"));
  mount(null);
  const user = await openMenu();
  await waitFor(() => expect(screen.getAllByText(i18n.t("orderAdd.failed"))).toHaveLength(2));
  await user.click(await item("orderAdd.empty"));
  expect(onAdd).toHaveBeenLastCalledWith("regular", client, undefined);
});

it("adds a prescription picked from the full list", async () => {
  mount();
  const user = await openMenu();
  await user.click(await item("orderAdd.other"));
  await user.click(await screen.findByText(/−2\.00/));
  expect(onAdd.mock.lastCall![0]).toBe("regular");
  expect(onAdd.mock.lastCall![2].order.order_data["final-prescription"]).toMatchObject({ r_sph: -2 });
});
