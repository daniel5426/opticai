import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Input } from "./input";
import { Card } from "./card";
import { FieldClearButton } from "./field-clear-button";
import { cn } from "@/utils/tailwind";
import { useListPlacement } from "@/hooks/useListPlacement";
import { loadCityCodes, loadStreets, normalizePlaceName, searchStreets } from "@/lib/israel-streets";

interface StreetLookupInputProps {
  value?: string;
  /** Called only when the user types, picks or clears. A stored street is never changed by itself. */
  onChange: (value: string) => void;
  /** The city as written in the client's address. */
  city?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  dir?: "rtl" | "ltr";
}

// The lists change at most daily.
const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_QUERY = { staleTime: DAY_MS, gcTime: DAY_MS, retry: 1, refetchOnWindowFocus: false } as const;

/** A street typed freely, with the city's official streets offered while typing. */
export function StreetLookupInput({ value = "", onChange, city = "", placeholder, className, disabled = false, dir: suppliedDir }: StreetLookupInputProps) {
  const { t, i18n } = useTranslation();
  const dir = suppliedDir ?? i18n.dir();
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  // Until something is typed, the whole list is offered and not only what matches the stored street.
  const [typed, setTyped] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const placement = useListPlacement(isOpen && !disabled, containerRef, listRef, { dir });

  const cityKey = normalizePlaceName(city);
  const wanted = isOpen && !disabled && Boolean(cityKey);
  const cities = useQuery({ queryKey: ["israel-cities"], queryFn: loadCityCodes, enabled: wanted, ...LIST_QUERY });
  const cityCode = cityKey ? cities.data?.get(cityKey) : undefined;
  const streets = useQuery({ queryKey: ["israel-streets", cityCode], queryFn: () => loadStreets(cityCode!), enabled: wanted && cityCode !== undefined, ...LIST_QUERY });
  const matches = useMemo(() => (streets.data ? searchStreets(streets.data, typed ? value : "") : []), [streets.data, typed, value]);

  const message = !cityKey ? t("streetLookup.chooseCity")
    : cities.isError || streets.isError ? t("streetLookup.failed")
      : cities.data && cityCode === undefined ? t("streetLookup.unknownCity")
        : !streets.data ? t("streetLookup.loading")
          : !matches.length ? t("streetLookup.noMatch") : null;

  const close = () => { setIsOpen(false); setHighlighted(-1); setTyped(false); };
  const change = (next: string) => {
    onChange(next);
    setTyped(true);
    setHighlighted(-1);
    setIsOpen(true);
  };
  const pick = (name: string) => {
    onChange(name);
    close();
  };

  useEffect(() => {
    if (!isOpen) return;
    const closeOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !listRef.current?.contains(target)) close();
    };
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [isOpen]);

  useEffect(() => {
    if (highlighted >= 0) listRef.current?.querySelector(`[data-index="${highlighted}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [highlighted]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Tab") return close();
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) return setIsOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      return setHighlighted((current) => Math.max(0, Math.min(matches.length - 1, current + step)));
    }
    if (event.key === "Enter" && isOpen && matches[highlighted]) {
      event.preventDefault();
      pick(matches[highlighted].name);
    }
  };

  const showClear = Boolean(value) && !disabled;
  return (
    <div ref={containerRef} className={cn("relative", className)} dir={dir} onKeyDown={handleKeyDown}>
      <Input
        ref={inputRef}
        type="text"
        name="address_street"
        role="combobox"
        autoComplete="off"
        aria-label={t("streetLookup.label")}
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
        value={value}
        onChange={(event) => change(event.target.value)}
        onClick={() => setIsOpen(true)}
        placeholder={placeholder}
        disabled={disabled}
        dir={dir}
        className={cn("h-9 text-start text-sm disabled:cursor-default disabled:opacity-100", showClear && "pe-6")}
      />
      {showClear && <FieldClearButton fieldRef={inputRef} onClear={() => change("")} label={t("streetLookup.label")} className="end-0" />}
      {isOpen && !disabled && createPortal(
        <Card ref={listRef} dir={dir} className="z-[9999] gap-0 overflow-y-auto border p-1 shadow-lg" style={{ ...placement, scrollbarWidth: "thin" }}>
          {message ? (
            <p role="status" className="text-muted-foreground px-2 py-1.5 text-xs">{message}</p>
          ) : (
            <div id={listId} role="listbox" aria-label={t("streetLookup.label")}>
              {matches.map((street, index) => (
                <div
                  key={street.name + index}
                  id={`${listId}-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={street.name === value}
                  className={cn("cursor-pointer rounded-sm px-2 py-1 text-start text-sm", index === highlighted ? "bg-accent" : "hover:bg-accent")}
                  // The cursor stays in the field.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(street.name)}
                >
                  {street.name}
                </div>
              ))}
            </div>
          )}
        </Card>,
        document.body,
      )}
    </div>
  );
}
