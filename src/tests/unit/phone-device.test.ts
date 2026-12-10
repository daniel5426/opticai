import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPhoneBrowser, prefersDesktopSite, setPhoneViewport } from "@/mobile/phone-device";

const device = ({ width, height = 900, touch, window: inner = width }: { width: number; height?: number; touch: boolean; window?: number }) => {
  vi.stubGlobal("screen", { width, height });
  vi.stubGlobal("navigator", { maxTouchPoints: touch ? 5 : 0 });
  vi.stubGlobal("innerWidth", inner);
};

describe("isPhoneBrowser", () => {
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as any).electronAPI;
  });

  it("recognizes a phone, upright or on its side", () => {
    device({ width: 390, height: 844, touch: true });
    expect(isPhoneBrowser()).toBe(true);
    device({ width: 844, height: 390, touch: true });
    expect(isPhoneBrowser()).toBe(true);
  });
  it("still recognizes it while the page is laid out 980px wide", () => {
    device({ width: 390, height: 844, touch: true, window: 980 });
    expect(isPhoneBrowser()).toBe(true);
  });
  it("treats a very narrow browser window like a phone", () => {
    device({ width: 1920, height: 1080, touch: false, window: 420 });
    expect(isPhoneBrowser()).toBe(true);
  });
  it("leaves computers, touch laptops and tablets on the desktop layout", () => {
    device({ width: 1440, touch: false });
    expect(isPhoneBrowser()).toBe(false);
    device({ width: 1366, height: 768, touch: true });
    expect(isPhoneBrowser()).toBe(false);
    device({ width: 768, height: 1024, touch: true });
    expect(isPhoneBrowser()).toBe(false);
  });
  it("never applies to the desktop app, however narrow its window", () => {
    device({ width: 1440, touch: false, window: 400 });
    (window as any).electronAPI = { platform: "darwin" };
    expect(isPhoneBrowser()).toBe(false);
    // The web build also has an electronAPI object, without a platform.
    (window as any).electronAPI = {};
    expect(isPhoneBrowser()).toBe(true);
  });
});

it("reads the desktop view preference", () => {
  expect(prefersDesktopSite()).toBe(false);
  localStorage.setItem("prysm:desktop-site", "1");
  expect(prefersDesktopSite()).toBe(true);
  localStorage.clear();
});

it("fits the page to the phone once", () => {
  setPhoneViewport(true);
  setPhoneViewport(true);
  expect(document.querySelectorAll('meta[name="viewport"]')).toHaveLength(1);
  document.querySelector('meta[name="viewport"]')!.remove();
});
