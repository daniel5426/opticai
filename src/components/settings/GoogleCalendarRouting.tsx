import React, { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertCircle, IconBuildingStore, IconCalendarPlus, IconLoader2, IconRefresh, IconUsers } from '@tabler/icons-react';
import { apiClient } from '@/lib/api-client';
import { useAppLocale } from '@/localization/use-app-locale';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';

export type Route = { calendar_id?: string; enabled?: boolean; all_workers?: boolean; workers?: number[]; creation_pending?: boolean };
export interface Routing {
  clinics: { id: number; name: string; synced?: boolean }[];
  workers: { id: number; name: string }[];
  routes: Record<string, Route>;
  can_include_workers: boolean;
  per_branch?: boolean;
}
interface Calendar { id: string; name: string; primary?: boolean }

export const NOT_SYNCED = '__off__';

/** The destination a branch currently shows: off, the primary calendar or a specific calendar. */
export function branchDestination(clinic: Routing['clinics'][number], route: Route | undefined) {
  const synced = clinic.synced ?? (route?.enabled !== false);
  return synced ? route?.calendar_id || 'primary' : NOT_SYNCED;
}

/** The body saved for a branch, keeping its team selection. */
export function routeBody(clinicId: number, destination: string, route: Route | undefined, data: Routing) {
  const workers = data.can_include_workers ? (route?.workers || []).filter(id => data.workers.some(worker => worker.id === id)) : [];
  return {
    clinic_id: clinicId,
    enabled: destination !== NOT_SYNCED,
    calendar_id: destination === NOT_SYNCED ? route?.calendar_id || 'primary' : destination,
    all_workers: data.can_include_workers && !!route?.all_workers,
    workers: data.can_include_workers && !route?.all_workers ? workers.sort((a, b) => a - b) : [],
  };
}

type Busy = { clinic: number | null; kind: 'load' | 'save' | 'create' };

export function GoogleCalendarRouting({ disabled = false, onChanged }: { disabled?: boolean; onChanged?: () => void }) {
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const id = useId();
  const [data, setData] = useState<Routing | null>(null);
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [error, setError] = useState<{ clinic: number | null; key: string } | null>(null);
  const [createFor, setCreateFor] = useState<number | null>(null);
  const [teamFor, setTeamFor] = useState<number | null>(null);
  const [teamDraft, setTeamDraft] = useState<{ all: boolean; workers: number[] }>({ all: false, workers: [] });
  const inFlight = useRef(false);
  const locked = disabled || busy !== null;

  const run = async (kind: Busy['kind'], clinic: number | null, work: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy({ clinic, kind });
    setError(null);
    try {
      await work();
    } catch (failure) {
      const key = failure instanceof Error && failure.message.startsWith('googleCalendar.') ? failure.message : 'googleCalendar.failed';
      setError({ clinic, key });
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const load = () => run('load', null, async () => {
    const [routing, writable] = await Promise.all([
      apiClient.googleCalendarRequest<Routing>('routing'),
      apiClient.googleCalendarRequest<Calendar[]>('calendars'),
    ]);
    setData(routing);
    setCalendars(writable);
  });

  useEffect(() => { void load(); }, []);

  const save = (clinicId: number, body: ReturnType<typeof routeBody>) => run('save', clinicId, async () => {
    setData(await apiClient.googleCalendarRequest<Routing>('routing', body, 'PUT'));
    onChanged?.();
  });

  const create = (clinicId: number) => run('create', clinicId, async () => {
    setData(await apiClient.googleCalendarRequest<Routing>('calendars', { clinic_id: clinicId }));
    setCalendars(await apiClient.googleCalendarRequest<Calendar[]>('calendars'));
    onChanged?.();
  });

  if (!data) {
    return <div className="space-y-2">
      {busy?.kind === 'load' && <div role="status" className="space-y-2">
        <span className="sr-only">{t('googleCalendar.loadingRoutes')}</span>
        <Skeleton className="h-14 rounded-lg" /><Skeleton className="h-14 rounded-lg" />
      </div>}
      {error && <div className="flex flex-wrap items-center gap-3 text-sm text-red-700 dark:text-red-300">
        <span role="alert">{t(error.key)}</span>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void load()}>{t('googleCalendar.retry')}</Button>
      </div>}
    </div>;
  }

  if (!data.clinics?.length) return <p className="text-sm text-muted-foreground">{t('googleCalendar.noClinics')}</p>;

  const otherCalendars = calendars.filter(calendar => !calendar.primary);
  const teamClinic = data.clinics.find(clinic => clinic.id === teamFor);

  return <div className="space-y-2">
    <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
      {data.clinics.map(clinic => {
        const route = data.routes[String(clinic.id)];
        const destination = branchDestination(clinic, route);
        const unavailable = destination !== NOT_SYNCED && destination !== 'primary' && !calendars.some(calendar => calendar.id === destination);
        const rowBusy = busy?.clinic === clinic.id;
        const uncertain = !!route?.creation_pending || (error?.clinic === clinic.id && error.key === 'googleCalendar.creationUncertain');
        const rowError = error?.clinic === clinic.id && error.key !== 'googleCalendar.creationUncertain' ? error.key : null;
        const teamCount = route?.all_workers ? null : (route?.workers || []).length;
        const selectId = `${id}-${clinic.id}`;
        return <li key={clinic.id} className="space-y-2 px-3.5 py-3 sm:px-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <IconBuildingStore className="size-4 shrink-0 text-muted-foreground" stroke={1.75} aria-hidden />
            <Label htmlFor={selectId} className="min-w-28 flex-1 font-medium leading-snug">{clinic.name}</Label>
            <div className="flex w-full items-center gap-1.5 sm:w-auto">
              <Select dir={direction} value={destination} clearable={false} disabled={locked}
                onValueChange={value => value !== destination && void save(clinic.id, routeBody(clinic.id, value, route, data))}>
                <SelectTrigger id={selectId} className="w-full sm:w-60" aria-invalid={unavailable}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NOT_SYNCED}>{t('googleCalendar.notSynced')}</SelectItem>
                  <SelectItem value="primary">{t('googleCalendar.primary')}</SelectItem>
                  {otherCalendars.map(calendar => <SelectItem key={calendar.id} value={calendar.id}>{calendar.name}</SelectItem>)}
                  {unavailable && <SelectItem value={destination} disabled>{t('googleCalendar.unavailableDestination')}</SelectItem>}
                </SelectContent>
              </Select>
              {rowBusy ? <IconLoader2 className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin" aria-label={t('googleCalendar.savingRoutes')} />
                : <span className="size-4 shrink-0" aria-hidden />}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 ps-7">
            {destination === NOT_SYNCED || destination === 'primary' ? <Button variant="ghost" size="sm" disabled={locked || uncertain}
              className="-ms-2 h-7 text-primary hover:text-primary" onClick={() => setCreateFor(clinic.id)}>
              <IconCalendarPlus stroke={2} aria-hidden />{t('googleCalendar.createBranchCalendar')}
            </Button> : null}
            {data.can_include_workers && destination !== NOT_SYNCED && <Button variant="ghost" size="sm" disabled={locked}
              className="-ms-2 h-7 text-muted-foreground" onClick={() => {
                setTeamDraft({ all: !!route?.all_workers, workers: route?.workers || [] });
                setTeamFor(clinic.id);
              }}>
              <IconUsers stroke={1.75} aria-hidden />
              {route?.all_workers ? t('googleCalendar.teamAll') : teamCount ? t('googleCalendar.teamCount', { count: teamCount }) : t('googleCalendar.teamOnlyMine')}
            </Button>}
          </div>
          {unavailable && <p className="ps-7 text-xs text-red-700 dark:text-red-300">{t('googleCalendar.calendarUnavailable')}</p>}
          {uncertain && <p role="alert" className="flex items-start gap-2 ps-7 text-xs text-red-700 dark:text-red-300">
            <IconAlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />{t('googleCalendar.creationUncertain')}
          </p>}
          {rowError && <p role="alert" className="ps-7 text-xs text-red-700 dark:text-red-300">{t(rowError)}</p>}
        </li>;
      })}
    </ul>
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs leading-relaxed text-muted-foreground">{t('googleCalendar.branchesHint')}</p>
      <Button variant="ghost" size="icon" disabled={locked} aria-label={t('googleCalendar.refreshCalendars')} title={t('googleCalendar.refreshCalendars')} onClick={() => void load()}>
        <IconRefresh className={busy?.kind === 'load' ? 'motion-safe:animate-spin' : undefined} stroke={1.75} aria-hidden />
      </Button>
    </div>
    {error && error.clinic === null && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t(error.key)}</p>}

    <Dialog open={createFor !== null} onOpenChange={open => { if (!open) setCreateFor(null); }}>
      <DialogContent dir={direction} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('googleCalendar.createBranchCalendar')}</DialogTitle>
          <DialogDescription>{t('googleCalendar.createCalendarHint', { name: data.clinics.find(clinic => clinic.id === createFor)?.name ?? '' })}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">{t('googleCalendar.cancel')}</Button></DialogClose>
          <Button disabled={locked} onClick={() => { const clinic = createFor; setCreateFor(null); if (clinic !== null) void create(clinic); }}>
            {t('googleCalendar.createCalendar')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={teamClinic !== undefined} onOpenChange={open => { if (!open) setTeamFor(null); }}>
      {teamClinic && <DialogContent dir={direction} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('googleCalendar.ownerOverview')}</DialogTitle>
          <DialogDescription>{t('googleCalendar.ownerOverviewHint', { name: teamClinic.name })}</DialogDescription>
        </DialogHeader>
        <div className="divide-y divide-border/70 rounded-md border border-border/70">
          <div className="flex min-h-9 items-center gap-2.5 px-3">
            <Checkbox id={`${id}-all-workers`} checked={teamDraft.all} onCheckedChange={value => setTeamDraft(draft => ({ ...draft, all: value === true }))} />
            <Label htmlFor={`${id}-all-workers`} className="min-h-9 flex-1 cursor-pointer py-2">{t('googleCalendar.allWorkers')}</Label>
          </div>
          {!teamDraft.all && (data.workers.length ? <div className="grid max-h-60 gap-x-3 overflow-y-auto p-1.5 sm:grid-cols-2">
            {data.workers.map(worker => <div key={worker.id} className="flex min-h-9 items-center gap-2.5 rounded-sm px-1.5 hover:bg-muted/50">
              <Checkbox id={`${id}-worker-${worker.id}`} checked={teamDraft.workers.includes(worker.id)} onCheckedChange={value => setTeamDraft(draft => ({
                ...draft, workers: value === true ? [...draft.workers, worker.id] : draft.workers.filter(workerId => workerId !== worker.id),
              }))} />
              <Label htmlFor={`${id}-worker-${worker.id}`} className="min-h-9 flex-1 cursor-pointer break-words py-2">{worker.name}</Label>
            </div>)}
          </div> : <p className="px-3 py-2 text-sm text-muted-foreground">{t('googleCalendar.noWorkers')}</p>)}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">{t('googleCalendar.cancel')}</Button></DialogClose>
          <Button disabled={locked} onClick={() => {
            const route = data.routes[String(teamClinic.id)];
            const body = routeBody(teamClinic.id, branchDestination(teamClinic, route), { ...route, all_workers: teamDraft.all, workers: teamDraft.workers }, data);
            setTeamFor(null);
            void save(teamClinic.id, body);
          }}>{t('googleCalendar.saveTeam')}</Button>
        </DialogFooter>
      </DialogContent>}
    </Dialog>
  </div>;
}
