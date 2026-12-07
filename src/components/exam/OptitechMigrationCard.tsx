import React from "react";
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/card';
import { FastInput } from './shared/OptimizedInputs';
import { OptitechCardData, OptitechCardType, formatOptitechValue } from '@/lib/optitech-cards';
import { optitechCardLayout, optitechVisibleFields, type OptitechEyeColumn } from '@/lib/optitech-native-view';
import { cn } from '@/utils/tailwind';

interface Props {
  type: OptitechCardType;
  data: OptitechCardData;
  onChange: (field: string, value: string) => void;
  isEditing: boolean;
  readBinding: (component: string, field: string, cardInstanceId?: string) => unknown;
  writeBinding: (component: string, field: string, value: string, cardInstanceId?: string) => void;
}

// Like the native cards: at most this many R/L columns side by side before wrapping.
const MAX_EYE_COLUMNS = 6;
const EYE_SUFFIX = /\s*[—–-]\s*(R|L|ימין|שמאל|D|G)$/;

/** OptiTech values with no native card, laid out like the system's exam cards (R/L grid, then single fields). */
export function OptitechMigrationCard({ type, data, onChange, isEditing, readBinding, writeBinding }: Props) {
  const { t, i18n } = useTranslation();
  const layout = optitechCardLayout(optitechVisibleFields(data));
  const sourceLabels = data.source_labels as Record<string, string> | undefined;
  const inputClass = cn(
    "h-8 min-w-0 text-xs disabled:cursor-default disabled:opacity-100",
    isEditing ? "bg-white dark:bg-background" : "bg-accent/50",
  );

  const read = (field: string) => {
    const binding = data.bindings?.[field];
    if (!binding) return data[field];
    return binding.cardInstanceId
      ? readBinding(binding.component, binding.field, binding.cardInstanceId)
      : readBinding(binding.component, binding.field);
  };
  const write = (field: string, value: string) => {
    const binding = data.bindings?.[field];
    if (!binding) return onChange(field, value);
    if (binding.cardInstanceId) writeBinding(binding.component, binding.field, value, binding.cardInstanceId);
    else writeBinding(binding.component, binding.field, value);
  };
  const label = (field: string) => sourceLabels?.[field] || t(`optitech.fields.${field}`, { defaultValue: field });
  const columnLabel = (column: OptitechEyeColumn) => {
    const field = column.R || column.L;
    return field ? label(field).replace(EYE_SUFFIX, "") : column.measure;
  };

  const input = (field: string | undefined, key: string, center = true) =>
    field ? (
      <FastInput
        key={key}
        type="text"
        aria-label={label(field)}
        name={`${type}-${field}`}
        value={formatOptitechValue(type, field, read(field))}
        onChange={(value) => write(field, value)}
        disabled={!isEditing}
        dir="auto"
        className={cn(inputClass, center && "px-1 text-center")}
      />
    ) : <div key={key} className="h-8" />;

  const chunks: OptitechEyeColumn[][] = [];
  for (let i = 0; i < layout.eyeColumns.length; i += MAX_EYE_COLUMNS) {
    chunks.push(layout.eyeColumns.slice(i, i + MAX_EYE_COLUMNS));
  }

  return (
    <Card className="examcard w-full pb-4 pt-3" dir={i18n.dir()}>
      <CardContent className="px-4">
        <div className="space-y-3">
          <div className="text-center">
            <h3 className="font-medium text-muted-foreground">{t(`optitech.cards.${type}`)}</h3>
            {typeof data.source_section === 'string' && (
              <p className="text-xs text-muted-foreground">{t(`optitech.sections.${data.source_section}`)}</p>
            )}
          </div>

          {chunks.map((columns, chunkIndex) => {
            const hasCombined = columns.some((column) => column.C);
            const rows: Array<"R" | "C" | "L"> = hasCombined ? ["R", "C", "L"] : ["R", "L"];
            return (
              <div
                key={chunkIndex}
                dir="ltr"
                className="exam-eye-grid grid items-center gap-2"
                style={{ gridTemplateColumns: `20px repeat(${columns.length}, minmax(0, 1fr))` }}
              >
                <div />
                {columns.map((column) => (
                  <div key={column.measure} className="flex h-4 items-center justify-center">
                    <span className="truncate text-xs font-medium text-muted-foreground" title={columnLabel(column)}>{columnLabel(column)}</span>
                  </div>
                ))}
                {rows.map((row) => (
                  <React.Fragment key={row}>
                    <div className="flex items-center justify-center">
                      {row !== "C" && <span className="text-base font-medium">{row}</span>}
                    </div>
                    {columns.map((column) => input(column[row], `${row}-${column.measure}`))}
                  </React.Fragment>
                ))}
              </div>
            );
          })}

          {layout.singles.length > 0 && (
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(6rem,1.5fr)] items-center gap-x-3 gap-y-2">
              {layout.singles.map((field) => (
                <div key={field} className="contents">
                  <span className="min-w-0 text-start text-xs text-muted-foreground" title={field}>{label(field)}</span>
                  {input(field, field, false)}
                </div>
              ))}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
