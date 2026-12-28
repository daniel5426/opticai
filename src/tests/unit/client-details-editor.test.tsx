import React from "react"
import { render as renderUi, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import userEvent from "@testing-library/user-event"
import { describe, expect, test, vi } from "vitest"
import { ClientDetailsTab } from "@/components/client/ClientDetailsTab"
import { Client } from "@/lib/db/schema-interface"
import {
  changedClientFields,
  getClientGenderLabel,
  normalizeClientForDraft,
  serializeClientDraftForUnsavedChanges,
  shouldClearStatusForHealthFund,
} from "@/lib/client-details-editor"

// The notifications Switch measures itself; jsdom has no ResizeObserver.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })

const { getPaginatedFamiliesMock } = vi.hoisted(() => ({
  getPaginatedFamiliesMock: vi.fn(() => Promise.resolve({
    items: [{
      id: 42,
      name: "כהן",
      clients: [{ id: 7, first_name: "דנה", last_name: "כהן" }],
    }],
    total: null,
    hasMore: false,
  })),
}))

vi.mock("@/lib/db/family-db", () => ({
  getPaginatedFamilies: getPaginatedFamiliesMock,
  getFamilyById: vi.fn(() => Promise.resolve(null)),
  createFamily: vi.fn(),
  addClientToFamily: vi.fn(),
  removeClientFromFamily: vi.fn(),
}))

vi.mock("@/components/migration/ImportedSourceDataDialog", () => ({
  ImportedSourceDataDialog: () => null,
}))

vi.mock("@/lib/api-client", () => ({
  apiClient: { getImportedProfileHistory: vi.fn().mockResolvedValue({data:{available:false,values:{}}}), getClientExamDates: vi.fn(() => Promise.resolve({ data: { first_exam_date: null, last_exam_date: null } })) },
}))

// The tab reads exam dates through React Query, which the app provides at its root.
const render = (ui: React.ReactElement) =>
  renderUi(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        {children}
      </QueryClientProvider>
    ),
  })

describe("client details editor helpers", () => {
  test("normalizes legacy loaded client values at the boundary", () => {
    const draft = normalizeClientForDraft({
      id: 1,
      gender: " female ",
      health_fund: " maccabi ",
      status: " זהב ",
    } as Client)

    expect(draft.gender).toBe("נקבה")
    expect(draft.health_fund).toBe("מכבי")
    expect(draft.status).toBe("זהב")
  })

  test("presents persisted gender values in the active locale", () => {
    expect(getClientGenderLabel("נקבה", "he")).toBe("נקבה")
    expect(getClientGenderLabel("female", "en")).toBe("female")
    expect(getClientGenderLabel("m", "fr")).toBe("homme")
  })

  test("finds what the user changed, cleaned, and leaves old spellings and spaces alone", () => {
    const loaded = {
      id: 1,
      first_name: " דנה ",
      last_name: " כהן ",
      email: " dana@example.com ",
      phone_mobile: "050-1111111",
      gender: "female",
      health_fund: "clalit",
      status: "רגיל",
      discount_percent: 10,
    } as Client
    const draft = normalizeClientForDraft(loaded)
    expect(changedClientFields(loaded, draft).fields).toEqual([])

    const changed = changedClientFields(loaded, {
      ...draft,
      first_name: " דניאל ",
      gender: "זכר",
      phone_mobile: "",
      discount_percent: "10" as unknown as number,
    })
    expect(changed.fields).toEqual(["first_name", "gender", "phone_mobile"])
    expect(changed.draft).toMatchObject({ first_name: "דניאל", gender: "זכר", phone_mobile: null, discount_percent: 10 })
  })

  test("only clears status when it is invalid for a manually changed health fund", () => {
    expect(shouldClearStatusForHealthFund("רגיל", "מכבי")).toBe(false)
    expect(shouldClearStatusForHealthFund("מושלם פלטינום", "מכבי")).toBe(true)
    expect(shouldClearStatusForHealthFund("", "מכבי")).toBe(false)
  })

  test("serializes client drafts with stable keys and trimmed text", () => {
    const first = serializeClientDraftForUnsavedChanges({
      last_name: " כהן ",
      first_name: "דנה",
      email: "",
    } as Client)
    const second = serializeClientDraftForUnsavedChanges({
      first_name: "דנה",
      last_name: "כהן",
    } as Client)

    expect(first).toBe(second)
  })
})

describe("ClientDetailsTab select display", () => {
  test("does not load family records until the picker is opened", () => {
    render(
      <ClientDetailsTab
        draft={{ id: 1 } as Client}
        isEditing={false}
        formRef={{ current: null }}
        onFieldChange={vi.fn()}
      />
    )

    expect(getPaginatedFamiliesMock).not.toHaveBeenCalled()
  })

  test("renders loaded gender, health fund, and status from the controlled draft", async () => {
    const draft = {
      id: 1,
      first_name: "דנה",
      last_name: "כהן",
      gender: "נקבה",
      health_fund: "כללית",
      status: "מושלם זהב",
    } as Client

    render(
      <ClientDetailsTab
        draft={draft}
        isEditing={false}
        formRef={{ current: null }}
        onFieldChange={vi.fn()}
        onStartEdit={vi.fn()}
        onSave={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getAllByText("נקבה").length).toBeGreaterThan(0)
      expect(screen.getAllByText("כללית").length).toBeGreaterThan(0)
      expect(screen.getAllByText("מושלם זהב").length).toBeGreaterThan(0)
    })
  })

  test("email and SMS marketing switch is off by default and edits send_notifications", async () => {
    const onFieldChange = vi.fn()
    render(
      <ClientDetailsTab draft={{ id: 1 } as Client} isEditing formRef={{ current: null }} onFieldChange={onFieldChange} />
    )
    const toggle = screen.getByRole("switch", { name: /אישור דיוור שיווקי במייל וב־SMS|clientSendNotifications/ })
    expect(toggle).toHaveAttribute("aria-checked", "false")
    await userEvent.click(toggle)
    expect(onFieldChange).toHaveBeenCalledWith("send_notifications", true)
  })

  test("keeps the address number input while hiding the additional phone input", () => {
    render(
      <ClientDetailsTab
        draft={{ id: 1, additional_phone: "03-5555555", address_number: "12/4" } as Client}
        isEditing={false}
        formRef={{ current: null }}
        onFieldChange={vi.fn()}
        onStartEdit={vi.fn()}
        onSave={vi.fn()}
      />
    )
    expect(screen.getByDisplayValue("12/4")).toHaveAttribute("name", "address_number")
    expect(screen.queryByDisplayValue("03-5555555")).not.toBeInTheDocument()
  })

  test.each(["edit", "new"] as const)("the house number comes before the postal code, in Tab order too (%s)", async (mode) => {
    render(
      <ClientDetailsTab draft={{ id: 1 } as Client} isEditing mode={mode === "new" ? "new" : undefined} formRef={{ current: null }} onFieldChange={vi.fn()} />
    )
    const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!
    input("address_street").focus()
    for (const name of ["address_number", "postal_code", "phone_mobile"]) {
      await userEvent.tab()
      expect(input(name)).toHaveFocus()
    }
  })

  test("the fax field shows only for a client with a fax, editing or not", () => {
    const props = { formRef: { current: null }, onFieldChange: vi.fn() }
    const view = render(<ClientDetailsTab draft={{ id: 1 } as Client} isEditing={false} {...props} />)
    expect(document.querySelector('input[name="fax"]')).toBeNull()
    view.rerender(<ClientDetailsTab draft={{ id: 1 } as Client} isEditing {...props} />)
    expect(document.querySelector('input[name="fax"]')).toBeNull()
    view.unmount()

    const withFax = render(<ClientDetailsTab draft={{ id: 2, fax: "03-1234567" } as Client} isEditing={false} {...props} />)
    expect(screen.getByDisplayValue("03-1234567")).toHaveAttribute("name", "fax")
    // Clearing it while editing keeps the field.
    withFax.rerender(<ClientDetailsTab draft={{ id: 2, fax: "" } as Client} isEditing {...props} />)
    expect(document.querySelector('input[name="fax"]')).not.toBeNull()
  })

  test("selecting a family emits a numeric family_id for new-client drafts", async () => {
    const onFieldChange = vi.fn()

    render(
      <ClientDetailsTab
        draft={{} as Client}
        isEditing={false}
        mode="new"
        formRef={{ current: null }}
        onFieldChange={onFieldChange}
      />
    )

    await userEvent.click(screen.getByRole("combobox", { name: "משפחה" }))
    expect(await screen.findByText("כהן דנה")).toBeInTheDocument()
    expect(getPaginatedFamiliesMock).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ limit: 25, includeTotal: false })
    )
    await userEvent.click(await screen.findByText("כהן"))

    expect(onFieldChange).toHaveBeenCalledWith("family_id", 42)
    expect(onFieldChange).toHaveBeenCalledWith("family_role", "אחר")
  })
})

describe("family of a client", () => {
  const open = async () => {
    const { default: i18n } = await import("@/localization/i18n")
    await i18n.changeLanguage("he")
    const onFieldChange = vi.fn()
    const view = render(<ClientDetailsTab draft={{} as Client} isEditing={false} mode="new" formRef={{ current: null }} onFieldChange={onFieldChange} />)
    return { i18n, onFieldChange, view }
  }

  test("a refused new family stays on screen, links nothing, and is repeated with the same key", async () => {
    const { createFamily } = await import("@/lib/db/family-db")
    vi.mocked(createFamily).mockRejectedValueOnce(new Error("refused")).mockResolvedValueOnce({ id: 42, name: "לוי" } as never)
    const { onFieldChange, view } = await open()
    const icon = (name: string) => view.container.querySelector(`svg.lucide-${name}`)!.closest("button")!
    await userEvent.click(screen.getByRole("button", { name: "+" }))
    const name = screen.getAllByPlaceholderText("הכנס שם משפחה").find((input) => !input.getAttribute("name"))!
    await userEvent.type(name, "לוי")
    await userEvent.click(icon("save"))
    expect(onFieldChange.mock.calls.filter(([field]) => String(field).startsWith("family"))).toEqual([])
    expect(name).toHaveValue("לוי")
    await userEvent.click(icon("save"))
    expect(onFieldChange).toHaveBeenCalledWith("family_id", 42)
    const [first, second] = vi.mocked(createFamily).mock.calls
    expect(first[1]).toEqual(expect.any(String))
    expect(second[1]).toBe(first[1])
  })

  test("a failed family search is an error with Retry, not an empty list", async () => {
    getPaginatedFamiliesMock.mockRejectedValueOnce(new Error("offline"))
    const { i18n } = await open()
    await userEvent.click(screen.getByRole("combobox", { name: "משפחה" }))
    await userEvent.click(await screen.findByRole("button", { name: i18n.t("saveStatus.retry") }))
    expect(await screen.findByText("כהן דנה")).toBeInTheDocument()
  })
})

for (const locale of ['he', 'en', 'fr']) {
  test(`home/work tabs retain independent edits and align telephone and fax values in ${locale}`, async () => {
    const {default:i18n} = await import('@/localization/i18n');
    await i18n.changeLanguage(locale);
    function ContactHarness() {
      const [draft, setDraft] = React.useState({id:1,phone_home:'02-1111111',phone_work:'02-2222222',fax:'02-3333333'} as Client);
      return <ClientDetailsTab draft={draft} isEditing formRef={{current:null}}
        onFieldChange={(field,value)=>setDraft(previous=>({...previous,[field]:value}))} />;
    }
    const {container} = render(<ContactHarness />);
    const home = await screen.findByRole('textbox',{name:i18n.t('clientContact.homePhone')});
    await userEvent.clear(home); await userEvent.type(home,'02-4444444');
    await userEvent.click(screen.getByRole('tab',{name:i18n.t('clientContact.work'),exact:true}));
    const work=screen.getByRole('textbox',{name:i18n.t('clientContact.workPhone')});
    expect(work).toHaveValue('02-2222222');
    await userEvent.clear(work); await userEvent.type(work,'02-5555555');
    await userEvent.click(screen.getByRole('tab',{name:i18n.t('clientContact.home'),exact:true}));
    expect(screen.getByRole('textbox',{name:i18n.t('clientContact.homePhone')})).toHaveValue('02-4444444');
    expect(container.querySelector('input[name="fax"]')).toHaveValue('02-3333333');
    expect(container.querySelector('input[name="fax"]')).toHaveAttribute('dir','ltr');
    expect(container.querySelector('input[name="fax"]')).toHaveClass(locale==='he'?'text-right':'text-left');
  });
}
