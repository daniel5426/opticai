import { useState, useRef, useEffect, useCallback } from "react"
import { format, isSameDay } from "date-fns"
import { Appointment } from "@/lib/db/schema-interface"
import { DragData, DragPosition, ResizeData } from "./types"
import { timeToMinutes, minutesToTime, getAppointmentEndTime } from "./utils"
import { toast } from "sonner"
import { appointmentSaveErrorMessage } from "@/lib/db/appointments-db"

interface UseDragAndResizeProps {
  calendarRef: React.RefObject<HTMLDivElement | null>
  workStartMinutes: number
  workEndMinutes: number
  getAppointmentDuration: (appointment: Appointment) => number
  isUserOnVacation: (userId?: number, dateStr?: string) => boolean
  visibleDates: Date[]
  updateAppointment: (base: Appointment, changes: Partial<Appointment>) => Promise<Appointment | null>
  setAppointments: React.Dispatch<React.SetStateAction<Appointment[]>>
  hourHeight: number
}

export function useDragAndResize({
  calendarRef,
  workStartMinutes,
  workEndMinutes,
  getAppointmentDuration,
  isUserOnVacation,
  visibleDates,
  updateAppointment,
  setAppointments,
  hourHeight
}: UseDragAndResizeProps) {
  const [draggedData, setDraggedData] = useState<DragData | null>(null)
  const [draggedBlockId, setDraggedBlockId] = useState<number | null>(null)
  const [dragPosition, setDragPosition] = useState<DragPosition | null>(null)
  const [resizeData, setResizeData] = useState<ResizeData | null>(null)
  const mouseDownPosRef = useRef<{ x: number; y: number } | null>(null)
  const isDraggingRef = useRef(false)
  const suppressClickRef = useRef(false)
  const pendingDragDataRef = useRef<DragData | null>(null)
  const [isPointerDown, setIsPointerDown] = useState(false)
  const lastDragSigRef = useRef<string | null>(null)
  // The appointment as it was before its edge was pulled, to compare with and to go back to.
  const resizeOriginalRef = useRef<Appointment | null>(null)

  const handleMouseDown = useCallback((e: React.MouseEvent, appointment: Appointment) => {
    if (resizeData) return

    e.preventDefault()
    e.stopPropagation()

    const rect = e.currentTarget.getBoundingClientRect()
    const offset = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    }

    pendingDragDataRef.current = {
      appointment,
      offset,
      originalElement: e.currentTarget as HTMLElement
    }
    mouseDownPosRef.current = { x: e.clientX, y: e.clientY }
    isDraggingRef.current = false
    suppressClickRef.current = false
    setIsPointerDown(true)
  }, [resizeData])

  const handleResizeStart = useCallback((e: React.MouseEvent, appointment: Appointment, type: 'top' | 'bottom') => {
    e.preventDefault()
    e.stopPropagation()

    resizeOriginalRef.current = appointment
    const appointmentDuration = getAppointmentDuration(appointment)
    const endTime = getAppointmentEndTime(appointment.time || '', appointmentDuration)
    setResizeData({
      appointmentId: appointment.id!,
      type,
      originalStart: appointment.time || '',
      originalEnd: endTime
    })

    document.body.style.userSelect = 'none'
  }, [getAppointmentDuration])

  const calculateDragPosition = useCallback((e: MouseEvent) => {
    if (!calendarRef.current || !draggedData) return null

    const calendarRect = calendarRef.current.getBoundingClientRect()
    const scrollableContainer = calendarRef.current.querySelector('.overflow-y-auto')
    const scrollTop = scrollableContainer ? scrollableContainer.scrollTop : 0
    const timeColumnWidth = 64
    const headerHeight = 40
    
    const gridRect = {
      left: 30,
      top: calendarRect.top + headerHeight,
      width: calendarRect.width - timeColumnWidth,
      height: calendarRect.height - headerHeight
    }

    const x = e.clientX - gridRect.left
    const y = e.clientY - gridRect.top - draggedData.offset.y + scrollTop

    const dayWidth = gridRect.width / visibleDates.length
    const rawDayIndex = Math.floor(x / dayWidth)
    const dayIndex = Math.max(0, Math.min(visibleDates.length - 1, visibleDates.length - 1 - rawDayIndex))
    const targetDate = visibleDates[dayIndex]

    const HOUR_HEIGHT = hourHeight
    const totalMinutesFromTop = Math.max(0, (y / HOUR_HEIGHT) * 60)
    const snappedMinutes = Math.round(totalMinutesFromTop / 15) * 15

    const appointmentDuration = draggedData ? getAppointmentDuration(draggedData.appointment) : 30
    const appointmentDurationMinutes = appointmentDuration
    const maxAllowedStartMinutes = workEndMinutes - appointmentDurationMinutes

    const targetStartMinutes = workStartMinutes + snappedMinutes
    const clampedStartMinutes = Math.max(workStartMinutes, Math.min(maxAllowedStartMinutes, targetStartMinutes))
    const clampedMinutesFromWorkStart = clampedStartMinutes - workStartMinutes

    const newTime = minutesToTime(clampedStartMinutes)
    const visualY = (clampedMinutesFromWorkStart / 60) * HOUR_HEIGHT

    return {
      x: dayIndex * dayWidth,
      y: visualY,
      date: targetDate,
      time: newTime
    }
  }, [calendarRef, draggedData, visibleDates, workStartMinutes, workEndMinutes, getAppointmentDuration, hourHeight])

  const calculateResizePosition = useCallback((e: MouseEvent) => {
    if (!calendarRef.current || !resizeData) return null

    const calendarRect = calendarRef.current.getBoundingClientRect()
    const scrollableContainer = calendarRef.current.querySelector('.overflow-y-auto')
    const scrollTop = scrollableContainer ? scrollableContainer.scrollTop : 0
    const timeColumnWidth = 64
    const headerHeight = 40
    
    const gridRect = {
      top: calendarRect.top + headerHeight,
      height: calendarRect.height - headerHeight,
      left: calendarRect.left + timeColumnWidth
    }

    const y = e.clientY - gridRect.top + scrollTop
    const HOUR_HEIGHT = hourHeight
    const totalMinutesFromTop = Math.max(0, (y / HOUR_HEIGHT) * 60)
    const snappedMinutes = Math.round(totalMinutesFromTop / 5) * 5

    const targetMinutes = workStartMinutes + snappedMinutes
    const clampedMinutes = Math.max(workStartMinutes, Math.min(workEndMinutes, targetMinutes))
    const newTime = minutesToTime(clampedMinutes)

    if (resizeData.type === 'top') {
      const originalEndMinutes = timeToMinutes(resizeData.originalEnd)
      const newStartMinutes = timeToMinutes(newTime)
      if (newStartMinutes < originalEndMinutes && newStartMinutes >= workStartMinutes) {
        return { startTime: newTime, endTime: resizeData.originalEnd }
      }
    } else {
      const originalStartMinutes = timeToMinutes(resizeData.originalStart)
      const newEndMinutes = timeToMinutes(newTime)
      const clampedEndMinutes = Math.min(newEndMinutes, workEndMinutes)
      const clampedEndTime = minutesToTime(clampedEndMinutes)
      
      if (clampedEndMinutes > originalStartMinutes) {
        return { startTime: resizeData.originalStart, endTime: clampedEndTime }
      }
    }

    return null
  }, [calendarRef, resizeData, workStartMinutes, workEndMinutes, hourHeight])

  const handleMouseMove = (e: MouseEvent) => {
    if (calendarRef.current && !resizeData) {
      if (!isDraggingRef.current && pendingDragDataRef.current && mouseDownPosRef.current) {
        const dx = e.clientX - mouseDownPosRef.current.x
        const dy = e.clientY - mouseDownPosRef.current.y
        const manhattan = Math.abs(dx) + Math.abs(dy)
        if (manhattan >= 4) {
          const startData = pendingDragDataRef.current
          setDraggedData(startData)
          setDraggedBlockId(startData.appointment.id!)
          isDraggingRef.current = true
          suppressClickRef.current = true
        }
      }

      if (isDraggingRef.current && draggedData) {
        const position = calculateDragPosition(e)
        if (position) {
          const sig = `${position.date.toDateString()}|${position.time}|${Math.round(position.y)}`
          if (lastDragSigRef.current !== sig) {
            lastDragSigRef.current = sig
            setDragPosition(position)
          }
        }
      }
    }

    if (resizeData && calendarRef.current) {
      e.preventDefault()
      const resizePosition = calculateResizePosition(e)
      if (resizePosition) {
        if (resizeData.type === 'top') {
          const originalEndMinutes = timeToMinutes(resizeData.originalEnd)
          const newStartMinutes = timeToMinutes(resizePosition.startTime)
          const newDuration = originalEndMinutes - newStartMinutes

          setAppointments(prev => prev.map(apt => {
            if (apt.id !== resizeData.appointmentId) return apt
            if (apt.time === resizePosition.startTime && apt.duration === newDuration) return apt
            return { ...apt, time: resizePosition.startTime, duration: newDuration }
          }))
        } else {
          const startMinutes = timeToMinutes(resizeData.originalStart)
          const newEndMinutes = timeToMinutes(resizePosition.endTime)
          const newDuration = newEndMinutes - startMinutes

          setAppointments(prev => prev.map(apt => {
            if (apt.id !== resizeData.appointmentId) return apt
            if (apt.time === resizeData.originalStart && apt.duration === newDuration) return apt
            return { ...apt, time: resizeData.originalStart, duration: newDuration }
          }))
        }
      }
    }
  }

  const handleMouseUp = async (e: MouseEvent) => {
    document.body.style.userSelect = ''

    if (isDraggingRef.current && draggedData && !resizeData) {
      const finalPosition = calculateDragPosition(e) || dragPosition
      if (!finalPosition) {
        pendingDragDataRef.current = null
        mouseDownPosRef.current = null
        isDraggingRef.current = false
        setIsPointerDown(false)
        setDraggedData(null)
        setDraggedBlockId(null)
        setDragPosition(null)
        setResizeData(null)
        lastDragSigRef.current = null
        return
      }

      const updatedAppointment = {
        ...draggedData.appointment,
        date: format(finalPosition.date, 'yyyy-MM-dd'),
        time: finalPosition.time
      }

      const originalAppointment = { ...draggedData.appointment }

      setDraggedData(null)
      setDraggedBlockId(null)
      setDragPosition(null)

      setAppointments(prev => prev.map(apt =>
        apt.id === updatedAppointment.id ? updatedAppointment : apt
      ))

      try {
        if (updatedAppointment.date && isUserOnVacation(updatedAppointment.user_id, updatedAppointment.date)) {
          toast.error('לא ניתן להעביר תור ליום חופשה של המשתמש')
          setAppointments(prev => prev.map(apt =>
            apt.id === originalAppointment.id ? originalAppointment : apt
          ))
          return
        }
        const result = await updateAppointment(originalAppointment, { date: updatedAppointment.date, time: updatedAppointment.time })
        if (result) {
          setAppointments(prev => prev.map(apt => apt.id === result.id ? { ...apt, ...result } : apt))
          toast.success("התור הועבר בהצלחה")
        } else {
          toast.error(appointmentSaveErrorMessage("שגיאה בהעברת התור"))
          setAppointments(prev => prev.map(apt =>
            apt.id === originalAppointment.id ? originalAppointment : apt
          ))
        }
      } catch (error) {
        console.error('Error moving appointment:', error)
        toast.error("שגיאה בהעברת התור")
        setAppointments(prev => prev.map(apt =>
          apt.id === originalAppointment.id ? originalAppointment : apt
        ))
      }
    }

    if (resizeData) {
      const resizePosition = calculateResizePosition(e)
      const original = resizeOriginalRef.current
      resizeOriginalRef.current = null
      setResizeData(null)

      if (original) {
        const show = (changes: Partial<Appointment>) => setAppointments(prev => prev.map(apt =>
          apt.id === original.id ? { ...apt, ...changes } : apt
        ))
        const before = { time: original.time, duration: original.duration }
        const start = resizePosition && resizeData.type === 'top' ? resizePosition.startTime : resizeData.originalStart
        const end = resizePosition && resizeData.type === 'bottom' ? resizePosition.endTime : resizeData.originalEnd
        const changes = { time: start, duration: timeToMinutes(end) - timeToMinutes(start) }

        if (start === resizeData.originalStart && end === resizeData.originalEnd) {
          // Released outside the grid or back where it was: nothing to save.
          show(before)
        } else {
          show(changes)
          try {
            const result = await updateAppointment(original, changes)
            if (result) {
              show(result)
              toast.success("התור עודכן בהצלחה")
            } else {
              toast.error(appointmentSaveErrorMessage("שגיאה בעדכון התור"))
              show(before)
            }
          } catch (error) {
            console.error('Error resizing appointment:', error)
            toast.error("שגיאה בעדכון התור")
            show(before)
          }
        }
      }
    }

    pendingDragDataRef.current = null
    mouseDownPosRef.current = null
    isDraggingRef.current = false
    setIsPointerDown(false)
    setDraggedData(null)
    setDraggedBlockId(null)
    setDragPosition(null)
    setResizeData(null)
    lastDragSigRef.current = null
  }

  useEffect(() => {
    if (isPointerDown || draggedData || resizeData) {
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      return () => {
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
      }
    }
  }, [isPointerDown, draggedData, resizeData])

  return {
    draggedData,
    draggedBlockId,
    dragPosition,
    resizeData,
    suppressClickRef,
    handleMouseDown,
    handleResizeStart
  }
}
