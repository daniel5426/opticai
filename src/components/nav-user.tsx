import React from "react"
import {
  IconDotsVertical,
  IconLogout,
  IconUserCircle,
  IconSettings,
  IconClock,
  IconPlayerPlay,
  IconPlayerStop,
  IconLock,
  IconX,
} from "@tabler/icons-react"
import { useLocation } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { User, WorkShift } from "@/lib/db/schema-interface"
import { ROLE_LEVELS, getRoleBadgeVariant, isRoleAtLeast } from "@/lib/role-levels"
import { useUser } from "@/contexts/UserContext"
import { useNavigationGuard } from "@/contexts/NavigationGuardContext"
import { authService, ClinicTrustRequiredError } from "@/lib/auth/AuthService"
import { apiClient } from "@/lib/api-client"
import { ApiError } from "@/lib/api-error"
import { 
  createWorkShift, 
  updateWorkShift 
} from "@/lib/db/work-shifts-db"
import { toast } from "sonner"
import { GuardedRouterLink } from "@/components/GuardedRouterLink"
import { useTranslation } from "react-i18next"
import { getActiveLocale, getDirection, normalizeLocale } from "@/localization/locale"

export function NavUser({
  currentUser,
  showShiftControls = true,
}: {
  currentUser?: User
  showShiftControls?: boolean
}) {
  const { i18n, t } = useTranslation()
  const locale = normalizeLocale(i18n.resolvedLanguage ?? i18n.language) ?? getActiveLocale()
  const direction = getDirection(locale)
  const { isMobile } = useSidebar()
  const { currentClinic, logoutUser, logoutClinic } = useUser()
  const { runGuard } = useNavigationGuard()
  const location = useLocation()
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [switchMenuOpen, setSwitchMenuOpen] = React.useState(false)
  const [switchTarget, setSwitchTarget] = React.useState<User | null>(null)
  const [password, setPassword] = React.useState("")
  const [clinicPin, setClinicPin] = React.useState("")
  const [needsClinicPin, setNeedsClinicPin] = React.useState(false)
  const [switchError, setSwitchError] = React.useState("")
  const [switching, setSwitching] = React.useState(false)
  const profileTrigger = React.useRef<HTMLButtonElement>(null)
  const handingOff = React.useRef(false)
  const clinicId = currentClinic?.id
  const profiles = useQuery({
    queryKey: ["clinic-login-profiles", currentClinic?.company_id, clinicId],
    enabled: menuOpen && switchMenuOpen && !!clinicId,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const response = await apiClient.getUsersByClinicPublic(clinicId!)
      if (response.error) throw new Error(response.error)
      return response.data ?? []
    },
  })
  const [showProfileModal, setShowProfileModal] = React.useState(false)
  const [currentTime, setCurrentTime] = React.useState(new Date())
  const queryClient = useQueryClient()
  const activeShiftKey = ["worker-stats", "active-shift", currentUser?.id] as const
  const activeShiftQuery = useQuery({
    queryKey: activeShiftKey,
    enabled: showShiftControls && !!currentUser?.id,
    staleTime: 0,
    refetchInterval: (query) => query.state.data ? 60_000 : false,
    queryFn: async () => {
      const response = await apiClient.getActiveWorkShift(currentUser!.id!)
      if (response.error) throw new Error(response.error)
      return response.data ?? null
    },
  })
  const activeShift = activeShiftQuery.data
  const [isStartingShift, setIsStartingShift] = React.useState(false)

  React.useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date())
    }, 1000)

    return () => clearInterval(timer)
  }, [])

  if (!currentUser) {
    return null
  }

  const closeSwitchDialog = () => {
    setSwitchTarget(null)
    setPassword("")
    setClinicPin("")
    setNeedsClinicPin(false)
    setSwitchError("")
  }

  const switchProfile = async (user: User, secret?: string, pin?: string) => {
    if (switching) return
    setSwitching(true)
    setSwitchError("")
    try {
      if (pin && currentClinic) {
        const verified = await authService.createClinicTrustSession(currentClinic.unique_id, pin)
        if (!verified) throw new ClinicTrustRequiredError()
        setNeedsClinicPin(false)
        setClinicPin("")
      }
      if (await authService.switchClinicUser(user, secret)) {
        closeSwitchDialog()
      } else {
        setPassword("")
        if (secret) setSwitchError("authLogin.invalidPassword")
        else toast.error(t("authLogin.failed"))
      }
    } catch (error) {
      if (error instanceof ClinicTrustRequiredError) {
        setSwitchTarget(user)
        setNeedsClinicPin(true)
      } else if (pin && error instanceof Error && error.message === "Invalid clinic credentials") {
        setSwitchError("authLogin.invalidClinicPin")
      } else {
        const key = needsClinicPin ? "authLogin.clinicVerificationFailed" : "authLogin.failed"
        if (switchTarget || pin) setSwitchError(key)
        else toast.error(t(key))
      }
    } finally {
      setSwitching(false)
    }
  }

  const selectProfile = (user: User) => {
    const usesPassword = !!user.has_password
    handingOff.current = !!usesPassword
    runGuard(() => {
      if (usesPassword) setSwitchTarget(user)
      else void switchProfile(user)
    })
  }

  const handleLogoutClinic = async () => {
    try {
      console.log('NavUser: Starting clinic logout')
      await logoutClinic()
      // AuthService will handle navigation automatically
      console.log('NavUser: Clinic logout completed')
    } catch (error) {
      console.error('NavUser: Error during clinic logout:', error)
    }
  }

  const openProfileModal = () => {
    handingOff.current = true
    setShowProfileModal(true)
  }

  const handleStartShift = async () => {
    if (!currentUser?.id) return
    
    setIsStartingShift(true)
    try {
      const now = new Date()
      const timeString = now.toTimeString().slice(0, 8)
      const dateString = now.toISOString().split('T')[0]
      
      const newShift = await createWorkShift({
        user_id: currentUser.id,
        start_time: timeString,
        date: dateString,
        status: 'active'
      })
      
      await queryClient.cancelQueries({ queryKey: activeShiftKey })
      queryClient.setQueryData(activeShiftKey, newShift)
      toast.success(t('settingsSave.shift.started'))
    } catch (error) {
      // Without an answer the shift may still have been opened; the server knows.
      const started = error instanceof ApiError && error.outcomeUnknown && (await activeShiftQuery.refetch()).data
      if (started) toast.success(t('settingsSave.shift.started'))
      else toast.error(t('settingsSave.shift.startFailed'))
    } finally {
      setIsStartingShift(false)
    }
  }

  const closeShift = async (id: number, changes: Pick<WorkShift, 'status' | 'end_time' | 'duration_minutes'>) => {
    try {
      await updateWorkShift({ id, ...changes })
    } catch (error) {
      // Without an answer the shift may still have been closed; the server knows.
      const current = await activeShiftQuery.refetch()
      return error instanceof ApiError && error.outcomeUnknown && !current.isError && current.data?.id !== id
    }
    await queryClient.cancelQueries({ queryKey: activeShiftKey })
    queryClient.setQueryData(activeShiftKey, null)
    return true
  }

  const handleEndShift = async () => {
    if (!activeShift?.id) return
    
    const now = new Date()
    const endTime = now.toTimeString().slice(0, 8)
    
    const startTime = new Date(`2000-01-01 ${activeShift.start_time}`)
    const endTimeDate = new Date(`2000-01-01 ${endTime}`)
    let durationMinutes = (endTimeDate.getTime() - startTime.getTime()) / (1000 * 60)
    
    if (durationMinutes < 0) {
      durationMinutes += 24 * 60
    }
    
    const minutes = Math.round(durationMinutes)
    if (await closeShift(activeShift.id, { end_time: endTime, duration_minutes: minutes, status: 'completed' })) {
      toast.success(t('settingsSave.shift.ended', { count: minutes }))
    } else {
      toast.error(t('settingsSave.shift.endFailed'))
    }
  }

  const handleCancelShift = async () => {
    if (!activeShift?.id) return
    
    if (await closeShift(activeShift.id, { status: 'cancelled' })) {
      toast.success(t('settingsSave.shift.cancelled'))
    } else {
      toast.error(t('settingsSave.shift.cancelFailed'))
    }
  }

  const displayName = currentUser.full_name?.trim() || currentUser.username
  const userInitials = displayName.charAt(0).toUpperCase()
  const roleKey = isRoleAtLeast(currentUser.role_level, ROLE_LEVELS.ceo) ? "ceo"
    : currentUser.role_level === ROLE_LEVELS.manager ? "manager"
    : currentUser.role_level === ROLE_LEVELS.worker ? "worker"
    : currentUser.role_level === ROLE_LEVELS.viewer ? "viewer" : "unknown"
  const roleName = t(`authLogin.profile.${roleKey}`)
  const isControlCenterRoute = location.pathname.startsWith("/control-center")
  const showClinicLogoutOptions =
    !isRoleAtLeast(currentUser.role_level, ROLE_LEVELS.ceo) ||
    (!!currentClinic && !isControlCenterRoute)
  const eligibleProfiles = (profiles.data ?? []).filter(user =>
    user.id !== currentUser.id && user.is_active !== false &&
    (user.has_password || user.auth_provider === "google" || !isRoleAtLeast(user.role_level, ROLE_LEVELS.ceo))
  )

  return (
    <>
      <SidebarMenu dir={direction}>
        <SidebarMenuItem dir={direction}>
          <DropdownMenu dir={direction} open={menuOpen} onOpenChange={open => {
            setMenuOpen(open)
            if (!open) setSwitchMenuOpen(false)
          }}>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton
                ref={profileTrigger}
                size="lg"
                className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              >
                <Avatar className="h-8 w-8 rounded-lg ">
                  {currentUser.profile_picture ? (
                    <AvatarImage src={currentUser.profile_picture} alt={displayName} />
                  ) : null}
                  <AvatarFallback className="rounded-lg ">
                    {userInitials}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 text-start text-sm leading-tight">
                  <span className="block truncate font-medium" dir="auto" title={displayName}>{displayName}</span>
                </div>
                <IconDotsVertical className="size-4 shrink-0" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              className="mb-4 w-72 max-w-[calc(100vw-1rem)] rounded-lg pb-2"
              side={isMobile ? "bottom" : direction === "rtl" ? "left" : "right"}
              align="start"
              sideOffset={4}
              onCloseAutoFocus={event => {
                if (handingOff.current) event.preventDefault()
                handingOff.current = false
              }}
            >
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2.5 px-2 py-2 text-start text-sm" dir={direction}>
                <Avatar className="h-8 w-8 rounded-lg">
                        {currentUser.profile_picture ? (
                          <AvatarImage src={currentUser.profile_picture} alt={displayName} />
                        ) : null}
                        <AvatarFallback className="rounded-lg ">
                          {userInitials}
                        </AvatarFallback>
                      </Avatar>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-medium [overflow-wrap:anywhere]"><bdi>{displayName}</bdi></p>
                    {currentUser.email && (
                      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]"><bdi dir="ltr">{currentUser.email}</bdi></p>
                    )}
                  </div>
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />

              
              {/* Current Time and Shift Controls */}
              {showShiftControls && (
                <div className="px-1 py-2 space-y-2">
                  {activeShift ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm" dir={direction}>
                        <div className="flex items-center">
                          <span className="font-mono">{currentTime.toLocaleTimeString('he-IL')}</span>
                          <div className="w-2"></div>
                          <IconClock className="h-4 w-4" />
                        </div>
                      </div>
                      <div className="text-xs text-green-600 text-start" dir={direction}>
                        משמרת פעילה מ-{activeShift.start_time}
                      </div>
                      <div className="flex gap-1 justify-end" dir={direction}>
                        <button
                          onClick={handleCancelShift}
                          className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-gray-100 hover:bg-gray-200 text-gray-700"
                          title="בטל משמרת"
                        >
                          <IconX className="h-3 w-3" />
                          בטל
                        </button>
                        <button
                          onClick={handleEndShift}
                          className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-red-100 hover:bg-red-200 text-red-700"
                          title="סיים משמרת"
                        >
                          <IconPlayerStop className="h-3 w-3" />
                          סיים
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-sm" dir={direction}>
                      <div className="flex items-center">
                        <span className="font-mono">{currentTime.toLocaleTimeString('he-IL')}</span>
                        <div className="w-2"></div>
                        <IconClock className="h-4 w-4" />
                      </div>
                      <button
                        onClick={handleStartShift}
                        disabled={isStartingShift || activeShiftQuery.isLoading}
                        className="flex items-center gap-1 px-2 py-1 text-xs rounded bg-green-100 hover:bg-green-200 text-green-700 disabled:opacity-50"
                        dir={direction}
                      >
                        {isStartingShift ? (
                          <>
                            <div className="w-3 h-3 border border-current border-t-transparent rounded-full animate-spin" />
                            מתחיל...
                          </>
                        ) : (
                          <>
                            <IconPlayerPlay className="h-3 w-3" />
                            התחל משמרת
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
              <DropdownMenuSeparator />

              
              <DropdownMenuGroup>
                <DropdownMenuItem 
                  className="flex justify-between items-center" 
                  dir={direction}
                  onSelect={openProfileModal}
                >
                  <span>{t("personalProfile")}</span>
                  <IconUserCircle className="mr-2" />
                </DropdownMenuItem>
                <DropdownMenuItem className="flex justify-between items-center" dir={direction} asChild>
                  <GuardedRouterLink to="/settings">
                    <span>הגדרות</span>
                    <IconSettings className="mr-2" />
                  </GuardedRouterLink>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {showClinicLogoutOptions ? (
                  <>
                    {clinicId ? (
                      <DropdownMenuSub open={switchMenuOpen} onOpenChange={setSwitchMenuOpen}>
                        <DropdownMenuSubTrigger disabled={switching}>
                          <span>{t("authLogin.switchUser")}</span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuPortal>
                          <DropdownMenuSubContent dir={direction} className="w-56 max-w-[calc(100vw-1rem)]">
                            <DropdownMenuGroup className="max-h-[min(18rem,50vh)] overflow-y-auto">
                              {profiles.isLoading && <DropdownMenuItem disabled>{t("loading")}</DropdownMenuItem>}
                              {profiles.isError && (
                                <DropdownMenuItem onSelect={event => {
                                  event.preventDefault()
                                  void profiles.refetch()
                                }}>{t("authLogin.retryProfiles")}</DropdownMenuItem>
                              )}
                              {profiles.isSuccess && eligibleProfiles.length === 0 && (
                                <DropdownMenuItem disabled>{t("authLogin.noOtherProfiles")}</DropdownMenuItem>
                              )}
                              {eligibleProfiles.map(user => (
                                <DropdownMenuItem key={user.id} onSelect={() => selectProfile(user)}>
                                  <span className="min-w-0 flex-1 truncate">{user.full_name?.trim() || user.username}</span>
                                  {user.has_password && <IconLock aria-hidden="true" />}
                                </DropdownMenuItem>
                              ))}
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => runGuard(logoutUser)}>
                              <span className="flex-1">{t("authLogin.logOutUser")}</span>
                              <IconLogout aria-hidden="true" />
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuPortal>
                      </DropdownMenuSub>
                    ) : (
                      <DropdownMenuItem onSelect={() => runGuard(logoutUser)}>
                        <span className="flex-1">{t("authLogin.logOutUser")}</span>
                        <IconLogout aria-hidden="true" />
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      className="flex justify-between items-center text-red-600 hover:text-red-700"
                      disabled={switching}
                      onSelect={() => runGuard(() => void handleLogoutClinic())}
                      dir={direction}
                    >
                      <span>{t("authLogin.logOutClinic")}</span>
                      <IconLogout className="mr-2" />
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem
                    className="flex justify-between items-center text-red-600 hover:text-red-700"
                    onClick={handleLogoutClinic}
                    dir={direction}
                  >
                    <span>התנתקות</span>
                    <IconLogout className="mr-2" />
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>

      <Dialog open={!!switchTarget} onOpenChange={open => {
        if (!open && !switching) closeSwitchDialog()
      }}>
        <DialogContent dir={direction} className="sm:max-w-sm" onCloseAutoFocus={event => {
          event.preventDefault()
          profileTrigger.current?.focus()
        }}>
          {switchTarget && (
            <form className="space-y-4" onSubmit={event => {
              event.preventDefault()
              void switchProfile(switchTarget, password || undefined, needsClinicPin ? clinicPin : undefined)
            }}>
              <DialogHeader>
                <DialogTitle>{t(needsClinicPin ? "authLogin.clinicVerificationTitle" : "authLogin.switchUser")}</DialogTitle>
                <DialogDescription>{needsClinicPin
                  ? t("authLogin.clinicVerificationDescription")
                  : t("authLogin.switchPasswordDescription", { name: switchTarget.full_name?.trim() || switchTarget.username })}</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="profile-switch-secret">{t(needsClinicPin ? "authLogin.clinicPin" : "authLogin.password")}</Label>
                <Input key={String(needsClinicPin)} id="profile-switch-secret" type="password" dir="ltr"
                  autoComplete={needsClinicPin ? "off" : "current-password"}
                  value={needsClinicPin ? clinicPin : password} disabled={switching} required
                  onChange={event => needsClinicPin ? setClinicPin(event.target.value) : setPassword(event.target.value)} />
                {switchError && <p role="alert" className="text-sm text-destructive">{t(switchError)}</p>}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeSwitchDialog} disabled={switching}>{t("authLogin.cancel")}</Button>
                <Button type="submit" disabled={switching || !(needsClinicPin ? clinicPin : password)} aria-busy={switching}>
                  {t(switching ? "loading" : "authLogin.continue")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={showProfileModal} onOpenChange={setShowProfileModal}>
        <DialogContent dir={direction} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
          onCloseAutoFocus={event => {
            event.preventDefault()
            profileTrigger.current?.focus()
          }}>
          <DialogHeader className="pe-6">
            <DialogTitle>{t("personalProfile")}</DialogTitle>
            <DialogDescription>{t("authLogin.profile.description")}</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 items-center gap-4 rounded-xl bg-muted/60 p-4">
            <Avatar className="size-14 shrink-0 rounded-lg">
              {currentUser.profile_picture ? (
                <AvatarImage src={currentUser.profile_picture} alt="" />
              ) : null}
              <AvatarFallback className="rounded-lg text-lg font-semibold">
                {userInitials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 space-y-1">
              <p className="text-lg font-semibold [overflow-wrap:anywhere]"><bdi>{displayName}</bdi></p>
              <Badge variant={getRoleBadgeVariant(currentUser.role_level)}>
                {roleName}
              </Badge>
            </div>
          </div>
          <dl className="min-w-0 divide-y text-sm">
            {[
              [t("authLogin.profile.username"), currentUser.username, "auto"],
              [t("authLogin.controlCenter.email"), currentUser.email, "ltr"],
              [t("clientContact.phone"), currentUser.phone, "ltr"],
              [t("authLogin.password"), t(currentUser.has_password ? "authLogin.profile.passwordSet" : "authLogin.profile.passwordUnset"), "auto"],
            ].filter(([, value]) => value).map(([label, value, valueDirection]) => (
              <div key={label} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] sm:gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 font-medium [overflow-wrap:anywhere]"><bdi dir={valueDirection}>{value}</bdi></dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  )
}
