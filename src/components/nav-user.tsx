import React from "react"
import {
  IconDotsVertical,
  IconLogout,
  IconUserCircle,
  IconSettings,
  IconClock,
  IconPlayerPlay,
  IconPlayerStop,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { User } from "@/lib/db/schema-interface"
import { ROLE_LEVELS, getRoleBadgeVariant, isRoleAtLeast } from "@/lib/role-levels"
import { useUser } from "@/contexts/UserContext"
import { apiClient } from "@/lib/api-client"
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
  const location = useLocation()
  const profileTrigger = React.useRef<HTMLButtonElement>(null)
  const handingOff = React.useRef(false)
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

  const handleLogoutUser = () => {
    logoutUser()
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
      
      if (newShift) {
        await queryClient.cancelQueries({ queryKey: activeShiftKey })
        queryClient.setQueryData(activeShiftKey, newShift)
        toast.success('משמרת התחילה')
      } else {
        toast.error('שגיאה בתחילת המשמרת')
      }
    } catch (error) {
      console.error('Error starting shift:', error)
      toast.error('שגיאה בתחילת המשמרת')
    } finally {
      setIsStartingShift(false)
    }
  }

  const handleEndShift = async () => {
    if (!activeShift?.id) return
    
    try {
      const now = new Date()
      const endTime = now.toTimeString().slice(0, 8)
      
      const startTime = new Date(`2000-01-01 ${activeShift.start_time}`)
      const endTimeDate = new Date(`2000-01-01 ${endTime}`)
      let durationMinutes = (endTimeDate.getTime() - startTime.getTime()) / (1000 * 60)
      
      if (durationMinutes < 0) {
        durationMinutes += 24 * 60
      }
      
      const updatedShift = await updateWorkShift({
        ...activeShift,
        end_time: endTime,
        duration_minutes: Math.round(durationMinutes),
        status: 'completed'
      })
      
      if (updatedShift) {
        await queryClient.cancelQueries({ queryKey: activeShiftKey })
        queryClient.setQueryData(activeShiftKey, null)
        toast.success(`משמרת הסתיימה (${Math.round(durationMinutes)} דקות)`)
      } else {
        void activeShiftQuery.refetch()
        toast.error('שגיאה בסיום המשמרת')
      }
    } catch (error) {
      console.error('Error ending shift:', error)
      toast.error('שגיאה בסיום המשמרת')
    }
  }

  const handleCancelShift = async () => {
    if (!activeShift?.id) return
    
    try {
      const cancelledShift = await updateWorkShift({
        ...activeShift,
        status: 'cancelled'
      })
      
      if (cancelledShift) {
        await queryClient.cancelQueries({ queryKey: activeShiftKey })
        queryClient.setQueryData(activeShiftKey, null)
        toast.success('המשמרת בוטלה')
      } else {
        void activeShiftQuery.refetch()
        toast.error('שגיאה בביטול המשמרת')
      }
    } catch (error) {
      console.error('Error cancelling shift:', error)
      toast.error('שגיאה בביטול המשמרת')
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

  return (
    <>
      <SidebarMenu dir={direction}>
        <SidebarMenuItem dir={direction}>
          <DropdownMenu dir={direction}>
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
                    <DropdownMenuItem
                      className="flex justify-between items-center"
                      onClick={handleLogoutUser}
                      dir={direction}
                    >
                      <span>התנתקות משתמש</span>
                      <IconLogout className="mr-2" />
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="flex justify-between items-center text-red-600 hover:text-red-700"
                      onClick={handleLogoutClinic}
                      dir={direction}
                    >
                      <span>התנתקות מרפאה</span>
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
