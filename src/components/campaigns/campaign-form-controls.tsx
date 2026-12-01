import React, { type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useAppLocale } from '@/localization/use-app-locale';
import { cn } from '@/utils/tailwind';

export const campaignSurfaceClassName = 'rounded-xl border border-border/50 bg-card p-4 shadow-sm sm:p-5';
export const campaignRuleTrackClassName = 'sm:grid-cols-[minmax(0,16rem)_minmax(0,10rem)_6rem_2.25rem]';

export function CampaignField({ id, label, className, children }: { id: string; label: string; className?: string; children: ReactNode }) {
  return <div className={cn('grid min-w-0 content-start gap-1.5', className)}><Label htmlFor={id} className="font-normal">{label}</Label>{children}</div>;
}

export function CampaignChoice({ id, label, value, onValueChange, className, disabled, options, placeholder }: { id?: string; label: string; value: string; onValueChange: (value: string) => void; className?: string; disabled?: boolean; options: { value: string; label: string }[]; placeholder?: string }) {
  const { direction } = useAppLocale();
  return <Select value={value} onValueChange={onValueChange} disabled={disabled} dir={direction} clearable={false}>
    <SelectTrigger id={id} aria-label={label} className={className}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent className="no-scrollbar">{options.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
  </Select>;
}

export function CampaignSetting({ id, label, checked, onCheckedChange }: { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <div className="inline-flex items-center gap-3"><Label htmlFor={id} className="min-w-0 font-normal leading-5">{label}</Label><Switch id={id} checked={checked} onCheckedChange={onCheckedChange} /></div>;
}

export function CampaignHint({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = React.useState(false);
  const { direction } = useAppLocale();
  return <Tooltip open={open} onOpenChange={setOpen}>
    <TooltipTrigger asChild><button type="button" aria-label={label} onClick={() => setOpen(true)}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
      <Info className="size-4" />
    </button></TooltipTrigger>
    <TooltipContent dir={direction} className="max-w-72 px-3 py-2 text-start leading-5">{text}</TooltipContent>
  </Tooltip>;
}
