import React from "react";
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';
import { FastInput } from './shared/OptimizedInputs';
import { OptitechCardData, OptitechCardType, optitechFieldNames, formatOptitechValue } from '@/lib/optitech-cards';
import { isOptitechPreviousSlot, optitechPreviousCommentFields } from '@/lib/optitech-previous-prescriptions';
import { OPTITECH_GLASSES_TEST_FIELDS, OPTITECH_GLASSES_TEST_SECTION, OptitechGlassesTestBox } from './OptitechGlassesTestBox';

interface Props {
  type: OptitechCardType;
  data: OptitechCardData;
  onChange: (field: string, value: string) => void;
  isEditing: boolean;
  readBinding: (component: string, field: string, cardInstanceId?: string) => unknown;
  writeBinding: (component: string, field: string, value: string, cardInstanceId?: string) => void;
}

// OptiTech's retinoscopy box: R/L rows by Sph/Cyl/Ax, then its type, distance and note.
const RETINOSCOPY_MEASURES = [["Sph", "Sph."], ["Cyl", "Cyl."], ["Ax", "Ax."]] as const;
const RETINOSCOPY_DETAILS = [["RetinoscopyMethod", "method"], ["RetinoscopyDistance", "distance"], ["RetinoscopyComments", "note"]] as const;

/** Which of OptiTech's two retinoscopy boxes a record is: its slot, else the suffix its fields carry. */
export function retinoscopySlot(data: OptitechCardData): 1 | 2 {
  const slot = Number((data.source_provenance as { slot?: unknown } | undefined)?.slot);
  if (slot === 1 || slot === 2) return slot;
  return Object.keys(data).some(key => /^Ref(?:Sph|Cyl|Ax)[RL]2$/.test(key)) ? 2 : 1;
}

/**
 * The fields a retinoscopy box shows. Measurements carry OptiTech's set suffix ("" or "2"); the
 * type, distance and note belong to the record, so a box kept on another set's record suffixes them.
 */
export function retinoscopyGridFields(box: 1 | 2, recordSlot: 1 | 2 = box): string[] {
  const suffix = box === 2 ? "2" : "";
  const detailSuffix = box === recordSlot ? "" : String(box);
  return [
    ...RETINOSCOPY_MEASURES.flatMap(([measure]) => (["R", "L"] as const).map(eye => `Ref${measure}${eye}${suffix}`)),
    ...RETINOSCOPY_DETAILS.map(([field]) => `${field}${detailSuffix}`),
  ];
}

type FieldAccess = { read: (field: string) => unknown; write: (field: string, value: string) => void };

const RETINOSCOPY_ID = /^(.*-retinoscopy-)(\d+)$/;
const provenanceOf = (value: unknown) => (value && typeof value === "object" ? value as { slot?: unknown; PrevId?: unknown } : {});

/**
 * OptiTech keeps both retinoscopy sets of one previous-glasses row as consecutive records
 * (…-retinoscopy-n for set 1, …-retinoscopy-n+1 for set 2). The card for set 1 shows both,
 * as OptiTech's screen does; a set-2 record shown that way has no card of its own.
 */
function pairedRecordId(data: OptitechCardData, step: 1 | -1, readBinding: Props["readBinding"], type: OptitechCardType): string | null {
  const match = String(data.card_instance_id ?? "").match(RETINOSCOPY_ID);
  if (!match) return null;
  const id = `${match[1]}${Number(match[2]) + step}`;
  if (readBinding(type, "card_instance_id", id) !== id || readBinding(type, "source_section", id) !== "retinoscopy-record") return null;
  const own = provenanceOf(data.source_provenance);
  const other = provenanceOf(readBinding(type, "source_provenance", id));
  const slots = step === 1 ? [1, 2] : [2, 1];
  return Number(own.slot) === slots[0] && Number(other.slot) === slots[1] && String(own.PrevId ?? "") === String(other.PrevId ?? "") ? id : null;
}

function RetinoscopyBox({ type, slot, recordSlot, access, isEditing }: { type: OptitechCardType; slot: 1 | 2; recordSlot: 1 | 2; access: FieldAccess; isEditing: boolean }) {
  const { t } = useTranslation();
  const suffix = slot === 2 ? "2" : "";
  const detailSuffix = slot === recordSlot ? "" : String(slot);
  const input = (field: string, label: string, className: string) => (
    <FastInput
      type="text"
      aria-label={label}
      name={`${type}-${field}`}
      value={formatOptitechValue(type, field, access.read(field))}
      onChange={value => access.write(field, value)}
      disabled={!isEditing}
      dir="auto"
      className={`h-8 text-xs disabled:cursor-default disabled:opacity-100 ${className}`}
    />
  );
  return (
    <fieldset className="border-border w-[17rem] space-y-2.5 rounded-lg border px-3 pt-1 pb-3">
      <legend className="text-primary px-1 text-xs font-semibold">{t(`optitech.retinoscopy.title${slot}`)}</legend>
      <div dir="ltr" className="grid grid-cols-[1rem_repeat(3,4.5rem)] items-center justify-center gap-x-2 gap-y-1.5">
        <div />
        {RETINOSCOPY_MEASURES.map(([measure, heading]) => (
          <div key={measure} className="text-center text-xs font-medium text-muted-foreground">{heading}</div>
        ))}
        {(["R", "L"] as const).map(eye => (
          <React.Fragment key={eye}>
            <div className="text-sm font-semibold">{eye}</div>
            {RETINOSCOPY_MEASURES.map(([measure, heading]) => (
              <React.Fragment key={measure}>{input(`Ref${measure}${eye}${suffix}`, `${heading} ${eye}${suffix && ` ${suffix}`}`, "w-[4.5rem] px-1 text-center")}</React.Fragment>
            ))}
          </React.Fragment>
        ))}
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
        {RETINOSCOPY_DETAILS.map(([field, key]) => (
          <div key={field} className="contents">
            <span className="text-xs whitespace-nowrap text-muted-foreground">{t(`optitech.retinoscopy.${key}`)}</span>
            {input(`${field}${detailSuffix}`, `${t(`optitech.retinoscopy.${key}`)}${suffix && ` ${suffix}`}`, "w-full min-w-0")}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function OptitechMigrationCard({ type, data, onChange, isEditing, readBinding, writeBinding }: Props) {
  const { t, i18n } = useTranslation();
  const glassesTest = data.source_section === OPTITECH_GLASSES_TEST_SECTION;
  const retinoscopy = data.source_section === 'retinoscopy-record';
  const slot = retinoscopy ? retinoscopySlot(data) : 1;
  // Set 2 of a pair shows in set 1's card; set 1 reads it from there.
  if (retinoscopy && slot === 2 && pairedRecordId(data, -1, readBinding, type)) return null;
  const pairId = retinoscopy && slot === 1 ? pairedRecordId(data, 1, readBinding, type) : null;
  const own: FieldAccess = { read: field => data[field], write: onChange };
  const paired: FieldAccess | null = pairId
    ? { read: field => readBinding(type, field, pairId), write: (field, value) => writeBinding(type, field, value, pairId) }
    : null;
  // Both sets, as OptiTech shows them; a set with no record of its own stays on this card's fields.
  // Each box's record: this one, or set 2's own record when it has one.
  const boxes: Array<[1 | 2, FieldAccess, 1 | 2]> = [[1, own, slot], [2, paired ?? own, paired ? 2 : slot]];
  const gridFields = retinoscopy ? new Set(boxes.filter(([, access]) => access === own).flatMap(([box, , recordSlot]) => retinoscopyGridFields(box, recordSlot))) : null;
  // A previous prescription shown in the glasses card's section keeps only its comments here.
  const previousComments = isOptitechPreviousSlot(data);
  const fields = previousComments
    ? optitechPreviousCommentFields(data)
    : optitechFieldNames(data).filter(field => !gridFields?.has(field) && (!glassesTest || !OPTITECH_GLASSES_TEST_FIELDS.has(field)));
  return (
    <Card className="examcard w-fit min-w-72 max-w-full py-3" dir={i18n.dir()}>
      <CardContent className="px-4">
        <h3 className="mb-1 text-center font-medium text-muted-foreground">{t(glassesTest ? "optitech.glassesTest.title" : previousComments ? "optitech.previousPrescriptions.comments" : `optitech.cards.${type}`)}</h3>
        {glassesTest
          ? <div className={fields.length ? "mb-3" : ""}><OptitechGlassesTestBox data={data} onChange={onChange} isEditing={isEditing} /></div>
          : retinoscopy
          ? <div className={`flex flex-wrap justify-center gap-3 ${fields.length ? "mb-3" : ""}`}>
              {boxes.map(([box, access, recordSlot]) => <RetinoscopyBox key={box} type={type} slot={box} recordSlot={recordSlot} access={access} isEditing={isEditing} />)}
            </div>
          : typeof data.source_section === 'string' && <p className="mb-3 text-center text-xs text-muted-foreground">{t(`optitech.sections.${data.source_section}`)}</p>}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,1fr)] items-center gap-x-3 gap-y-2">
          {fields.map(field => {
            const binding = data.bindings?.[field];
            const value = binding
              ? binding.cardInstanceId
                ? readBinding(binding.component, binding.field, binding.cardInstanceId)
                : readBinding(binding.component, binding.field)
              : data[field];
            const sourceLabels = data.source_labels as Record<string, string> | undefined;
            const label = sourceLabels?.[field] || t(`optitech.fields.${field}`, { defaultValue: field });
            return (
              <div key={field} className="contents">
                <span className="min-w-0 text-start text-xs text-muted-foreground" title={field}>{label}</span>
                <FastInput
                  type="text"
                  aria-label={label}
                  name={`${type}-${field}`}
                  value={formatOptitechValue(type, field, value)}
                  onChange={value => binding
                    ? binding.cardInstanceId
                      ? writeBinding(binding.component, binding.field, value, binding.cardInstanceId)
                      : writeBinding(binding.component, binding.field, value)
                    : onChange(field, value)}
                  disabled={!isEditing}
                  // Values read from the label's side, as the screen's language runs.
                  dir={i18n.dir()}
                  className="h-8 min-w-0 text-start text-xs disabled:cursor-default disabled:opacity-100"
                />
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
