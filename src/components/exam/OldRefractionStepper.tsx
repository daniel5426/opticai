import React, { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CustomModal } from "@/components/ui/custom-modal";
import { inputSyncManager } from "@/lib/input-sync-manager";
import { formatIsoDate } from "@/lib/iso-date";
import { hasTypedOldRefraction, loadOldPrescriptions, oldPrescriptionNeighbors, type OldPrescriptionEntry } from "@/lib/old-refraction-source";
import { useAppLocale } from "@/localization/use-app-locale";
import { StepArrow } from "./shared/StepArrow";

interface OldRefractionStepperProps {
  clientId: number;
  /** Undefined for an exam that is not saved yet. */
  examId?: number;
  examDate: string;
  /** The tab on screen. */
  data: Record<string, any>;
  onFill: (entry: OldPrescriptionEntry) => void;
}

/** Arrows on both sides of the Old Refraction card, through the client's earlier prescriptions. */
export function OldRefractionStepper({ clientId, examId, examDate, data, onFill }: OldRefractionStepperProps) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  // Reading the earlier exams takes several requests, so they wait until the pointer or the focus reaches the card.
  const [wanted, setWanted] = useState(false);
  const [pending, setPending] = useState<"older" | "newer" | null>(null);
  const [asking, setAsking] = useState<OldPrescriptionEntry | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const { data: entries, isError, refetch } = useQuery({
    queryKey: ["old-refraction-history", clientId, examId ?? "new", examDate],
    queryFn: () => loadOldPrescriptions(clientId, { id: examId, date: examDate }),
    enabled: wanted && clientId > 0,
    staleTime: 60_000,
  });

  useEffect(() => {
    const card = anchor.current?.parentElement;
    if (!card || wanted) return;
    const want = () => setWanted(true);
    card.addEventListener("pointerenter", want);
    card.addEventListener("focusin", want);
    return () => {
      card.removeEventListener("pointerenter", want);
      card.removeEventListener("focusin", want);
    };
  }, [wanted]);

  const neighbors = entries ? oldPrescriptionNeighbors(entries, data) : null;
  const step = (toward: "older" | "newer") => {
    // A value still being typed counts as typed.
    inputSyncManager.flush();
    setWanted(true);
    setPending(toward);
    if (!entries && isError) void refetch();
  };

  // Runs after the flushed value reached the card, and after the list arrived.
  useEffect(() => {
    if (!pending) return;
    if (!entries) {
      if (isError) {
        setPending(null);
        toast.error(t("examList.oldRx.failed"));
      }
      return;
    }
    setPending(null);
    const target = oldPrescriptionNeighbors(entries, data)[pending];
    if (!target) return;
    if (hasTypedOldRefraction(data)) setAsking(target);
    else onFill(target);
  }, [pending, entries, isError, data, onFill, t]);

  const arrow = (toward: "older" | "newer") => {
    const target = neighbors?.[toward];
    const end = toward === "older" ? "noOlder" : "noNewer";
    const onRight = (toward === "older") === (direction === "rtl");
    return (
      <StepArrow
        toward={toward}
        atEnd={Boolean(neighbors) && !target}
        loading={pending === toward && !entries}
        label={target ? t(`examList.oldRx.${toward}`, { date: formatIsoDate(target.date) || "—" }) : t(`examList.oldRx.${neighbors ? end : "loading"}`)}
        onStep={() => step(toward)}
        className={`absolute top-1/2 z-10 w-4 -translate-y-1/2 ${onRight ? "right-0" : "left-0"}`}
      />
    );
  };

  return (
    <>
      <span ref={anchor} hidden />
      {arrow("older")}
      {arrow("newer")}
      {asking && (
        <CustomModal
          isOpen
          onClose={() => setAsking(null)}
          onConfirm={() => {
            onFill(asking);
            setAsking(null);
          }}
          title={t("examList.oldRx.replaceTitle")}
          description={t("examList.oldRx.replaceText", { date: formatIsoDate(asking.date) || "—" })}
          confirmText={t("examList.oldRx.replace")}
          cancelText={t("examList.oldRx.keep")}
          showCloseButton={false}
        />
      )}
    </>
  );
}
