import * as React from "react";
import { flushSync } from "react-dom";

import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useAppLocale } from "@/localization/use-app-locale";
import { getDateLocale } from "@/localization/date-locale";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { inputSyncManager } from "@/lib/input-sync-manager";
import { useHelperTabIndex } from "@/lib/order-tab-stops";

/**
 * Puts in the slashes of DD/MM/YYYY as the user types digits ("230226" shows "23/02/26").
 * A typed separator after a one-digit day or month pads it ("3/" is "03/"); other text is left as typed.
 */
export function formatTypedDate(raw: string): string {
  if (/[^\d/.\-\s]/.test(raw) || /^\d{4}-/.test(raw)) return raw;
  const parts = ["", "", ""];
  let index = 0;
  for (const char of raw.replace(/\s/g, "")) {
    if (/\d/.test(char)) {
      if (index < 2 && parts[index].length === 2) index++;
      if (parts[index].length < (index === 2 ? 4 : 2)) parts[index] += char;
    } else if (index < 2 && parts[index]) {
      parts[index] = parts[index].padStart(2, "0");
      index++;
    }
  }
  const [day, month, year] = parts;
  let text = day;
  if (index >= 1 || day.length === 2) text += `/${month}`;
  if (index >= 2 || month.length === 2) text += `/${year}`;
  return text;
}

interface DateInputProps {
  name: string;
  value: string | undefined;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  className?: string;
  disabled?: boolean;
  dir?: "rtl" | "ltr";
  "aria-label"?: string;
  /** The field may be emptied. Otherwise an emptied field returns to its saved date. */
  clearable?: boolean;
  /** For a date of birth: a two-digit year never lands in the future. */
  past?: boolean;
}

export function DateInput({
  name,
  value,
  onChange,
  className,
  disabled = false,
  dir,
  "aria-label": ariaLabel,
  clearable = false,
  past = false,
}: DateInputProps) {
  const { locale, direction } = useAppLocale();
  const { t } = useTranslation();
  const helperTabIndex = useHelperTabIndex();
  const [isOpen, setIsOpen] = React.useState(false);
  const [textValue, setTextValue] = React.useState<string>("");
  const [isInvalid, setIsInvalid] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const formatDateToString = (date: Date): string => {
    const day = date.getDate().toString().padStart(2, "0");
    const month = (date.getMonth() + 1).toString().padStart(2, "0");
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
  };

  const parseKnownDateString = (rawValue: string): Date | null => {
    const trimmed = rawValue.trim();
    if (!trimmed) return null;

    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      const [, year, month, day] = isoMatch;
      const parsed = new Date(Number(year), Number(month) - 1, Number(day));
      return !isNaN(parsed.getTime()) ? parsed : null;
    }

    const parts = trimmed.split(/[\/\-\.]/);
    if (parts.length !== 3) return null;

    let day: number;
    let month: number;
    let year: number;

    if (parts[0].length === 4) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10);
      day = parseInt(parts[2], 10);
    } else {
      day = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10);
      year = parseInt(parts[2], 10);
    }

    if (year < 100) year += 2000;

    const parsed = new Date(year, month - 1, day);
    if (
      isNaN(parsed.getTime()) ||
      parsed.getDate() !== day ||
      parsed.getMonth() !== month - 1 ||
      parsed.getFullYear() !== year
    ) {
      return null;
    }

    return parsed;
  };

  const savedDate = value ? parseKnownDateString(value) : null;
  const savedText = savedDate ? formatDateToString(savedDate) : "";

  // Turning editing off drops text that was never a date.
  React.useEffect(() => {
    setTextValue(savedText);
    setIsInvalid(false);
  }, [value, disabled]);

  const parseDateFromText = (
    text: string,
  ): { date: Date; isoString: string } | null => {
    if (!text.trim()) return null;

    const trimmed = text.trim();

    const isoMatch = trimmed.match(/^\d{4}-\d{2}-\d{2}$/);
    if (isoMatch) {
      const date = parseKnownDateString(trimmed);
      if (!date) return null;
      return {
        date,
        isoString: trimmed,
      };
    }

    const parts = trimmed.split(/[\/\-\.]/);
    if (parts.length === 3) {
      let day: number, month: number, year: number;

      if (parts[0].length === 4) {
        year = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
        day = parseInt(parts[2], 10);
      } else {
        day = parseInt(parts[0], 10);
        month = parseInt(parts[1], 10);
        year = parseInt(parts[2], 10);
      }

      if (year < 100) {
        year += 2000;
        if (past && new Date(year, month - 1, day) > new Date()) year -= 100;
      }

      if (
        day >= 1 &&
        day <= 31 &&
        month >= 1 &&
        month <= 12 &&
        year >= 1900 &&
        year <= 2100
      ) {
        const date = new Date(year, month - 1, day);
        if (
          !isNaN(date.getTime()) &&
          date.getDate() === day &&
          date.getMonth() === month - 1
        ) {
          const isoString = `${year}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
          return { date, isoString };
        }
      }
    }

    return null;
  };

  const textRef = React.useRef(textValue);
  textRef.current = textValue;

  const emit = (next: string) => {
    onChange({ target: { name, value: next } } as React.ChangeEvent<HTMLInputElement>);
  };

  /** Hands the typed text to the form. Text that is not a date stays in the field and is reported. */
  const commit = (report: boolean) => {
    const text = textRef.current;
    const parsed = parseDateFromText(text);
    if (!parsed && text.trim()) {
      setIsInvalid(true);
      if (report || !isInvalid) toast.error(t("clientRecords.invalidDate", { text: `\u2066${text}\u2069` }), { id: "invalid-date" });
      return;
    }
    inputSyncManager.unregister(sync);
    setIsInvalid(false);
    if (!parsed) {
      if (clearable && savedText) emit("");
      else setTextValue(savedText);
      return;
    }
    setTextValue(formatDateToString(parsed.date));
    emit(parsed.isoString);
  };
  const commitRef = React.useRef(commit);
  commitRef.current = commit;
  const isDirtyRef = React.useRef((): boolean => false);
  isDirtyRef.current = () => textRef.current !== savedText;
  // Saving with the keyboard leaves the cursor in the field, so the typed text is handed over on request as well,
  // before the save reads the form.
  const sync = React.useRef(() => flushSync(() => commitRef.current(true))).current;
  React.useEffect(() => () => inputSyncManager.unregister(sync), [sync]);
  React.useEffect(() => {
    if (textValue === savedText || disabled) inputSyncManager.unregister(sync);
    else inputSyncManager.register(sync, () => isDirtyRef.current());
  }, [disabled, savedText, sync, textValue]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newText = e.target.value;
    setIsInvalid(false);
    // While deleting, keep what is left so a slash can be erased.
    setTextValue(newText.length < textValue.length ? newText : formatTypedDate(newText));
  };

  const handleTextBlur = () => commit(false);

  const handleCalendarSelect = (date: Date | undefined) => {
    if (date) {
      const year = date.getFullYear();
      const month = date.getMonth() + 1;
      const day = date.getDate();
      const isoString = `${year}-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
      emit(isoString);
      setIsOpen(false);
    }
  };

  const selectedDate = savedDate || undefined;

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <div data-slot="date-input" className="relative">
        <Input
          ref={inputRef}
          type="text"
          id={name}
          name={name}
          aria-label={ariaLabel}
          aria-invalid={isInvalid || undefined}
          dir={dir ?? "ltr"}
          center
          inputMode="numeric"
          value={textValue}
          onChange={handleTextChange}
          onBlur={handleTextBlur}
          disabled={disabled}
          style={{ scrollbarWidth: "none" }}
          className={`h-9 px-9 text-sm ${disabled ? "bg-accent/50" : "bg-field"} disabled:cursor-default disabled:opacity-100 ${className || ""}`}
          placeholder=""
        />
        <PopoverTrigger asChild>
          <button
            type="button"
            tabIndex={helperTabIndex}
            disabled={disabled}
            aria-label={t("chooseDate")}
            className="pointer-events-auto absolute top-1/2 right-3 -translate-y-1/2 transform disabled:pointer-events-none disabled:opacity-50"
          >
            <svg
              className="text-muted-foreground h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
              />
            </svg>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end" dir={direction}>
          <Calendar
            mode="single"
            dir={direction}
            locale={getDateLocale(locale)}
            formatters={{
              formatMonthDropdown: (date) =>
                new Intl.DateTimeFormat(locale, { month: "short" }).format(date),
            }}
            selected={selectedDate}
            onSelect={handleCalendarSelect}
            initialFocus
          />
        </PopoverContent>
      </div>
    </Popover>
  );
}
