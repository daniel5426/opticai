// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepModifiedLinkClicksInApp } from "@/lib/in-app-link-clicks";

/** A link whose own handler records the clicks it receives, like the router's Link. */
function link(href: string) {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  a.textContent = "go";
  const plainClicks = vi.fn();
  a.addEventListener("click", (event) => {
    event.preventDefault();
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.button === 0) plainClicks();
  });
  document.body.appendChild(a);
  return { a, plainClicks };
}

const click = (init: MouseEventInit) => new MouseEvent("click", { bubbles: true, cancelable: true, ...init });

describe("keepModifiedLinkClicksInApp", () => {
  let stop: () => void = () => {};
  afterEach(() => {
    stop();
    document.body.innerHTML = "";
  });

  it("turns a shift/ctrl/cmd click on an in-app link into a plain click on it", () => {
    stop = keepModifiedLinkClicksInApp();
    const { a, plainClicks } = link("/he/orders");
    const shift = click({ shiftKey: true });
    a.dispatchEvent(shift);
    a.dispatchEvent(click({ ctrlKey: true }));
    a.dispatchEvent(click({ metaKey: true }));

    expect(shift.defaultPrevented).toBe(true);
    expect(plainClicks).toHaveBeenCalledTimes(3);
  });

  it("turns a middle click on an in-app link into a plain click", () => {
    stop = keepModifiedLinkClicksInApp();
    const { a, plainClicks } = link("/orders");
    a.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(plainClicks).toHaveBeenCalledTimes(1);
  });

  it("leaves plain clicks, right clicks and external links alone", () => {
    stop = keepModifiedLinkClicksInApp();
    const internal = link("/clients");
    internal.a.dispatchEvent(click({}));
    internal.a.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2, shiftKey: true }));
    expect(internal.plainClicks).toHaveBeenCalledTimes(1);

    const external = link("https://example.com");
    const shift = click({ shiftKey: true });
    external.a.dispatchEvent(shift);
    expect(external.plainClicks).not.toHaveBeenCalled();
  });
});
