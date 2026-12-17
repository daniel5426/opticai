import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";

const server = vi.hoisted(() => ({
  clients: {} as Record<number, Record<string, unknown>>,
  puts: [] as Array<{ id: number; body: Record<string, any> }>,
  gate: null as Promise<void> | null,
  reply: null as null | ((id: number, body: Record<string, any>) => object),
}));
vi.mock("@/lib/api-client", () => ({
  apiClient: {
    getClient: async (id: number) => server.clients[id] ? { data: { ...server.clients[id] }, status: 200 } : { error: "HTTP 500", status: 500 },
    updateClient: async (id: number, body: Record<string, any>) => {
      server.puts.push({ id, body });
      if (server.gate) await server.gate;
      const refused = server.reply?.(id, body);
      if (refused) return refused;
      const { base_values: _base, ...changes } = body;
      server.clients[id] = { ...server.clients[id], ...changes };
      return { data: { ...server.clients[id] }, status: 200 };
    },
    getFamily: async (id: number) => ({ data: { id, name: `Family ${id}` } }),
  },
}));
vi.mock("@/lib/auth/AuthService", () => ({ authService: { getSession: () => null } }));

import { useClientDetailsEditor } from "@/hooks/client/useClientDetailsEditor";
import { clientQueryKeys } from "@/hooks/client/useClientTabQueries";
import { registerConflictDialog } from "@/lib/save-conflicts";
import { mergedIntoClient, saveErrorMessage } from "@/lib/save-error-message";
import i18n from "@/localization/i18n";

beforeEach(async () => {
  server.clients = {
    1: { id: 1, first_name: "A", last_name: "One", national_id: "", phone_mobile: "", gender: "male", discount_percent: 0, notes: null },
    2: { id: 2, first_name: "B", last_name: "Two", national_id: "999", phone_mobile: "" },
  };
  server.puts = [];
  server.gate = null;
  server.reply = null;
  await i18n.changeLanguage("en");
});

async function open(id = 1) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(({ id }: { id: number }) => useClientDetailsEditor(id), {
    wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    initialProps: { id },
  });
  await waitFor(() => expect(view.result.current.draftClient?.id).toBe(id));
  act(() => view.result.current.startEdit());
  return { ...view, queryClient };
}
const save = async (view: Awaited<ReturnType<typeof open>>) => {
  let result: unknown;
  await act(async () => { result = await view.result.current.saveDraft().catch((error) => error); });
  return result;
};

test("saves only the changed field and keeps what another computer stored meanwhile", async () => {
  const view = await open();
  act(() => view.result.current.updateDraftField("first_name", "A2"));
  await save(view);
  expect(server.puts[0]).toEqual({ id: 1, body: { first_name: "A2", base_values: { first_name: "A" } } });

  // Another computer adds the ID number, and this screen refreshes behind the open form.
  server.clients[1] = { ...server.clients[1], national_id: "123456782" };
  await act(async () => { await view.queryClient.invalidateQueries({ queryKey: clientQueryKeys.client(1) }); });
  act(() => view.result.current.updateDraftField("phone_mobile", "050"));
  await save(view);
  expect(server.puts[1].body).toEqual({ phone_mobile: "050", base_values: { phone_mobile: null } });
  expect(server.clients[1].national_id).toBe("123456782");
});

test("compares with the value the form was opened with, not with a refreshed copy", async () => {
  const view = await open();
  act(() => view.result.current.updateDraftField("notes", "mine"));
  server.clients[1] = { ...server.clients[1], notes: "theirs" };
  await act(async () => { await view.queryClient.invalidateQueries({ queryKey: clientQueryKeys.client(1) }); });
  await save(view);
  expect(server.puts[0].body.base_values).toEqual({ notes: null });
});

test("asks when both changed the same field, and shows the stored value after keeping theirs", async () => {
  const asked = vi.fn(async (_conflicts: unknown) => ({ family_id: "theirs" as const }));
  const unregister = registerConflictDialog(asked);
  const view = await open();
  act(() => view.result.current.updateDraftField("family_id", 7));
  server.clients[1] = { ...server.clients[1], family_id: 8 };
  server.reply = () => ({ error: "field_conflict", status: 409, errorDetail: { code: "field_conflict", fields: { family_id: 8 } } });
  await save(view);
  expect(asked.mock.calls[0][0]).toEqual([{ key: "family_id", label: "Family", mine: "Family 7", theirs: "Family 8" }]);
  expect(view.result.current.draftClient?.family_id).toBe(8);
  unregister();
});

test("a slow save for one client never shows on the client opened next", async () => {
  const view = await open();
  act(() => view.result.current.updateDraftField("first_name", "A2"));
  let release = () => {};
  server.gate = new Promise((resolve) => { release = resolve; });
  let saving: Promise<unknown>;
  act(() => { saving = view.result.current.saveDraft(); });
  view.rerender({ id: 2 });
  expect(view.result.current.isEditing).toBe(false);
  await waitFor(() => expect(view.result.current.draftClient?.id).toBe(2));
  release();
  await act(async () => { expect(await saving).toBeUndefined(); });
  expect(view.result.current.draftClient?.first_name).toBe("B");
  expect(view.result.current.isEditing).toBe(false);
  expect(server.clients[1].first_name).toBe("A2");
});

test("an emptied discount is stored as empty, and a decimal one is named without sending anything", async () => {
  server.clients[1].discount_percent = 10;
  const view = await open();
  act(() => view.result.current.updateDraftField("discount_percent", "12.5"));
  act(() => view.result.current.updateDraftField("notes", "kept"));
  const reason = await save(view);
  expect(server.puts).toHaveLength(0);
  expect(saveErrorMessage(reason, "failed")).toContain("Discount (%)");
  expect(view.result.current.draftClient?.notes).toBe("kept");

  act(() => view.result.current.updateDraftField("discount_percent", ""));
  await save(view);
  expect(server.puts[0].body).toMatchObject({ discount_percent: null, notes: "kept" });
});

test("a save to a merged client keeps the typed values and names the file that stayed", async () => {
  const view = await open();
  act(() => view.result.current.updateDraftField("notes", "typed"));
  server.reply = () => ({ error: "client_merged", status: 409, errorDetail: { code: "client_merged", client_id: 2 } });
  const reason = await save(view);
  expect(mergedIntoClient(reason)).toBe(2);
  expect(view.result.current.isEditing).toBe(true);
  expect(view.result.current.draftClient?.notes).toBe("typed");
});

test("names the field the server refused", async () => {
  const view = await open();
  act(() => view.result.current.updateDraftField("email", "x"));
  server.reply = () => ({ error: "HTTP 422", status: 422, errorDetail: [{ loc: ["body", "email"], type: "value_error", msg: "bad" }] });
  expect(saveErrorMessage(await save(view), "failed")).toContain("\"Email\"");
});
