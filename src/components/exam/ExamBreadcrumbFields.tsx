import { importedExamName } from "@/lib/opticplus-cards";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoreVertical, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UserSelect } from "@/components/ui/user-select";
import type { DetailProps } from "@/components/exam/ExamCardRenderer";
import { useAppLocale } from "@/localization/use-app-locale";
import { ExamNameField } from "./ExamNameField";
import { FastInput } from "./shared/OptimizedInputs";
import { ExamStepper } from "./ExamStepper";
import { formatIsoDate } from "@/lib/iso-date";

// The pencil on its own, right beside the menu button (size-7, with the row's gap taken back).
const PENCIL_WIDTH = 28;
// The arrows on both sides of the date, and beside a date field the one that opens the list of exams.
const STEPPER_WIDTH = 52;
const LIST_ARROW_WIDTH = 26;

/** `onOpenExam` adds arrows to the client's other exams around the date. */
export function ExamBreadcrumbFields({ detailProps, onOpenExam }: { detailProps: DetailProps; onOpenExam?: (examId: number) => void }) {
  const { direction } = useAppLocale();
  const { t } = useTranslation();
  const { exam, formData, isEditing, handleInputChange, handleSelectChange, setFormData } = detailProps;
  const [density, setDensity] = useState<"full" | "name" | "pencil" | "menu">("full");
  const densityRef = useRef(density);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const measurementRef = useRef<HTMLDivElement>(null);
  const examName = importedExamName(t, formData.test_name, formData.type);
  const isContactOrder = formData.type === "softoptic_contact_order";
  const nameWidth = `${Math.min(isContactOrder ? 42 : 24, Math.max(10, (examName || t("examName")).length + (isContactOrder ? 5 : 2)))}ch`;
  // Room for the pencil, which stays at the end of the name.
  const nameBoxWidth = `calc(${nameWidth} + 1.75rem)`;
  // The date is always on screen; without room for its field it is plain text, and the field is in the menu.
  const hideDate = density !== "full";
  const hideName = density === "pencil" || density === "menu";

  useLayoutEffect(() => {
    const fields = fieldsRef.current;
    const measurement = measurementRef.current;
    const row = fields?.closest<HTMLElement>("[data-header-scroll-row]");
    if (!fields || !measurement || !row) return;

    const measure = () => {
      const rowStyle = getComputedStyle(row);
      const children = Array.from(row.children);
      const occupiedWidth = children.reduce(
        (width, child) => width + child.getBoundingClientRect().width,
        0,
      ) + parseFloat(rowStyle.columnGap || "0") * (children.length - 1)
        + parseFloat(rowStyle.paddingLeft) + parseFloat(rowStyle.paddingRight);
      const otherWidth = occupiedWidth - fields.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(measurement).columnGap) || 0;
      const [nameSpace, dateSpace, menuSpace, textDateSpace] = Array.from(measurement.children)
        .map((child) => child.getBoundingClientRect().width + gap);
      const fullWidth = nameSpace + dateSpace + menuSpace;
      const textDateWidth = textDateSpace + menuSpace;
      const availableWidth = row.clientWidth + 1;
      const nextDensity = otherWidth + fullWidth <= availableWidth
        ? "full"
        : otherWidth + nameSpace + textDateWidth <= availableWidth ? "name"
          : otherWidth + PENCIL_WIDTH + textDateWidth <= availableWidth ? "pencil" : "menu";

      if (nextDensity === densityRef.current) return;
      // Commit an in-progress field before moving it between header and popover.
      const focused = document.activeElement;
      if (focused instanceof HTMLInputElement
        && focused.name === "exam_date"
        && (fields.contains(focused) || focused.closest("[data-exam-breadcrumb-popover]"))) {
        focused.blur();
      }
      densityRef.current = nextDensity;
      setDensity(nextDensity);
    };

    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    [row, fields, measurement, ...Array.from(row.children)].forEach(
      (element) => observer.observe(element),
    );
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  const nameRef = useRef<HTMLDivElement>(null);
  const renameRequested = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const openNames = () => nameRef.current?.querySelector<HTMLElement>("[role=combobox]")?.click();
  useEffect(() => {
    // Inside the menu the field may not be there yet; the menu opens its list once it is.
    if (!isEditing || !renameRequested.current || !nameRef.current) return;
    renameRequested.current = false;
    openNames();
  }, [isEditing]);
  const rename = () => {
    if (isEditing && nameRef.current) return openNames();
    renameRequested.current = true;
    if (hideName) setMenuOpen(true);
    if (isEditing) return;
    // The page's own way into edit mode, which also takes the baseline for unsaved changes.
    window.dispatchEvent(new Event("prysm:scan-edit-exam"));
  };

  const renameButton = (className: string) => (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={`text-muted-foreground hover:text-foreground ${className}`}
      aria-label={t("examList.rename")}
      title={t("examList.rename")}
      onClick={rename}
    >
      <Pencil className="size-3.5" />
    </Button>
  );
  const nameInput = (
    <div ref={nameRef} className={`relative ${hideName ? "w-full" : "shrink-0"}`}>
      {isEditing ? (
        <ExamNameField
          exam={exam}
          name={formData.test_name}
          type={formData.type}
          onChange={(name) => handleSelectChange(name, "test_name")}
          className={hideName ? "h-9" : "hover:bg-muted h-8 px-2 text-base font-medium"}
          style={hideName ? undefined : { width: nameBoxWidth }}
        />
      ) : (
        <>
          <FastInput
            name="test_name"
            aria-label={t("examName")}
            placeholder={t("examName")}
            value={examName}
            title={examName}
            readOnly
            disabled
            dir={direction}
            className={hideName ? "h-9 w-full pe-8 text-sm" : "h-8 min-w-0 border-transparent bg-transparent ps-2 pe-8 text-start text-base font-medium shadow-none disabled:bg-transparent disabled:opacity-100"}
            style={hideName ? undefined : { width: nameBoxWidth }}
          />
          {renameButton("absolute inset-y-0 end-0.5 my-auto size-7")}
        </>
      )}
    </div>
  );
  const dateInput = (
    <DateInput
      name="exam_date"
      aria-label={t("date")}
      dir="ltr"
      value={formData.exam_date}
      onChange={handleInputChange}
      disabled={!isEditing}
      className={`${hideDate ? "h-9 w-full text-sm" : "h-8 border-transparent bg-transparent ps-2 shadow-none hover:bg-muted/50 disabled:bg-transparent"} ${direction === "rtl" ? "text-end" : "text-start"}`}
    />
  );

  const shownDate = formData.exam_date ? formatIsoDate(formData.exam_date) : "—";
  const dateText = <span className="text-sm tabular-nums" dir="ltr">{shownDate}</span>;
  const stepper = (date: React.ReactNode, dateIsText = false) => (
    <ExamStepper clientId={Number(formData.client_id) || 0} examId={exam?.id} onOpenExam={onOpenExam} dateIsText={dateIsText}>{date}</ExamStepper>
  );

  return (
    <div ref={fieldsRef} className="flex shrink-0 items-center gap-1" dir={direction} data-exam-breadcrumb-density={density}>
      <div ref={measurementRef} aria-hidden="true" className="pointer-events-none invisible fixed top-0 start-0 flex w-max items-center gap-1">
        <span className="shrink-0 text-base font-medium md:text-sm" style={{ width: nameBoxWidth }} />
        <span className="flex shrink-0 items-center gap-1">
          <span className="px-1">/</span>
          <span style={{ width: `calc(9rem + ${STEPPER_WIDTH + LIST_ARROW_WIDTH}px)` }} />
        </span>
        <span className="w-8 shrink-0" />
        <span className="flex shrink-0 text-sm tabular-nums" style={{ paddingInlineEnd: STEPPER_WIDTH }}>{shownDate}</span>
      </div>
      {!hideName ? nameInput : null}
      {!hideDate ? (
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-muted-foreground px-1" aria-hidden="true">/</span>
          {/* A saved date that is not being edited is text, as in a narrow header. */}
          {isEditing || !onOpenExam ? stepper(<div className="w-36">{dateInput}</div>) : stepper(dateText, true)}
        </div>
      ) : stepper(dateText, true)}
      {density === "pencil" ? renameButton("-me-1 size-7 shrink-0") : null}
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={t("examDetails")} title={t("examDetails")}>
            <MoreVertical className="h-4 w-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          dir={direction}
          className="w-64 space-y-4 text-start"
          data-exam-breadcrumb-popover=""
          onOpenAutoFocus={(event) => {
            if (!renameRequested.current) return;
            event.preventDefault();
            if (!isEditing) return;
            renameRequested.current = false;
            openNames();
          }}
        >
          {hideName ? (
            <div className="space-y-1.5">
              <label className="text-muted-foreground text-xs">{t("examName")}</label>
              {nameInput}
            </div>
          ) : null}
          {hideDate ? (
            <div className="space-y-1.5">
              <label className="text-muted-foreground text-xs">{t("date")}</label>
              {dateInput}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <label className="text-muted-foreground text-xs" id="exam-practitioner-label">{t("practitioner")}</label>
            <UserSelect
              value={formData.user_id}
              disabled={!isEditing}
              dir={direction}
              aria-labelledby="exam-practitioner-label"
              placeholder={t("practitioner")}
              autoDefaultToCurrentUser={isEditing}
              onValueChange={(userId) => setFormData((prev) => ({ ...prev, user_id: userId }))}
            />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
