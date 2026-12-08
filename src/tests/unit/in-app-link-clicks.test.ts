// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepModifiedLinkClicksInApp } from "@/lib/in-app-link-clicks";

function link(href: string) {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  a.textContent = "go";
  document.body.appendChild(a);
  return a;
}

describe("keepModifiedLinkClicksInApp", () => {
  let stop: () => void = () => {};
  afterEach(() => {
    stop();
    document.body.innerHTML = "";
  });

  it("opens a shift/ctrl-clicked in-app link in place instead of a new window", () => {
    const navigate = vi.fn();
    stop = keepModifiedLinkClicksInApp(navigate);
    const a = link("/exams");

    const shift = new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true });
    a.dispatchEvent(shift);
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));

    expect(shift.defaultPrevented).toBe(true);
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith("/exams");
  });

  it("handles a middle click on an in-app link", () => {
    const navigate = vi.fn();
    stop = keepModifiedLinkClicksInApp(navigate);
    link("/orders").dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(navigate).toHaveBeenCalledWith("/orders");
  });

  it("leaves plain clicks, right clicks and external links alone", () => {
    const navigate = vi.fn();
    stop = keepModifiedLinkClicksInApp(navigate);
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    link("/clients").dispatchEvent(plain);
    link("/clients").dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2, shiftKey: true }));
    link("https://example.com").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));

    expect(plain.defaultPrevented).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});
