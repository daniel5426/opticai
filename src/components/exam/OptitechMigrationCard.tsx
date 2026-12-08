import React from "react";
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';
import { FastInput } from './shared/OptimizedInputs';
import { OptitechCardData, OptitechCardType, optitechFieldNames, formatOptitechValue } from '@/lib/optitech-cards';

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

/** The record's fields shown in the retinoscopy box; any others stay in the card's list below it. */
export function retinoscopyGridFields(slot: 1 | 2): string[] {
  const suffix = slot === 2 ? "2" : "";
  return [
    ...RETINOSCOPY_MEASURES.flatMap(([measure]) => (["R", "L"] as const).map(eye => `Ref${measure}${eye}${suffix}`)),
    ...RETINOSCOPY_DETAILS.map(([field]) => field),
  ];
}

function RetinoscopyBox({ type, data, onChange, isEditing }: Pick<Props, "type" | "data" | "onChange" | "isEditing">) {
  const { t } = useTranslation();
  const slot = retinoscopySlot(data);
  const suffix = slot === 2 ? "2" : "";
  const input = (field: string, label: string, centered = true) => (
    <FastInput
      type="text"
      aria-label={label}
      name={`${type}-${field}`}
      value={formatOptitechValue(type, field, data[field])}
      onChange={value => onChange(field, value)}
      disabled={!isEditing}
      dir="auto"
      className={`h-8 min-w-0 text-xs disabled:cursor-default disabled:opacity-100 ${centered ? "px-1 text-center" : ""}`}
    />
  );
  return (
    <div className="space-y-3">
      <p className="text-center text-xs text-muted-foreground">{t(`optitech.retinoscopy.title${slot}`)}</p>
      <div dir="ltr" className="grid grid-cols-[20px_repeat(3,minmax(0,1fr))] items-center gap-2">
        <div />
        {RETINOSCOPY_MEASURES.map(([measure, heading]) => (
          <div key={measure} className="text-center text-xs font-medium text-muted-foreground">{heading}</div>
        ))}
        {(["R", "L"] as const).map(eye => (
          <React.Fragment key={eye}>
            <div className="text-center text-base font-medium">{eye}</div>
            {RETINOSCOPY_MEASURES.map(([measure, heading]) => (
              <React.Fragment key={measure}>{input(`Ref${measure}${eye}${suffix}`, `${heading} ${eye}`)}</React.Fragment>
            ))}
          </React.Fragment>
        ))}
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {RETINOSCOPY_DETAILS.map(([field, key]) => (
          <div key={field} className="contents">
            <span className="text-start text-xs text-muted-foreground">{t(`optitech.retinoscopy.${key}`)}</span>
            {input(field, t(`optitech.retinoscopy.${key}`), false)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function OptitechMigrationCard({ type, data, onChange, isEditing, readBinding, writeBinding }: Props) {
  const { t, i18n } = useTranslation();
  const retinoscopy = data.source_section === 'retinoscopy-record';
  const gridFields = retinoscopy ? new Set(retinoscopyGridFields(retinoscopySlot(data))) : null;
  const fields = optitechFieldNames(data).filter(field => !gridFields?.has(field));
  return (
    <Card className="examcard w-full py-3" dir={i18n.dir()}>
      <CardContent className="px-4">
        <h3 className="mb-1 text-center font-medium text-muted-foreground">{t(`optitech.cards.${type}`)}</h3>
        {retinoscopy
          ? <div className={fields.length ? "mb-3" : undefined}><RetinoscopyBox type={type} data={data} onChange={onChange} isEditing={isEditing} /></div>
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
                  dir="auto"
                  className="h-8 min-w-0 text-xs disabled:cursor-default disabled:opacity-100"
                />
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
