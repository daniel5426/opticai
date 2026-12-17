import React, { useState, useEffect, useRef } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { User } from '@/lib/db/schema-interface'
import { getRoleLabel } from '@/lib/role-levels'
import { getAllUsers, getUsersByClinic } from '@/lib/db/users-db'
import { useUser } from '@/contexts/UserContext'
import { LoadError } from '@/components/LoadError'

interface UserSelectProps {
  value?: number
  onValueChange: (userId: number) => void
  placeholder?: string
  disabled?: boolean
  users?: User[]
  onUsersLoaded?: (users: User[]) => void
  autoDefaultToCurrentUser?: boolean
  dir?: "rtl" | "ltr"
  "aria-labelledby"?: string
}

export function UserSelect({ value, onValueChange, placeholder = "בחר משתמש", disabled = false, users: usersProp, onUsersLoaded, autoDefaultToCurrentUser = true, dir = "rtl", "aria-labelledby": ariaLabelledby }: UserSelectProps) {
  const [users, setUsers] = useState<User[]>(usersProp || [])
  const [loading, setLoading] = useState(!usersProp)
  const { currentUser, currentClinic } = useUser()
  const initializedRef = useRef(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (usersProp) {
      setUsers(usersProp)
      setLoading(false)
      if (autoDefaultToCurrentUser && !initializedRef.current && (!value || value === 0) && currentUser?.id) {
        initializedRef.current = true
        onValueChange(currentUser.id)
      }
      return
    }
    const key = currentClinic?.id ? `users_cache_${currentClinic.id}` : 'users_cache_all'
    try {
      const cachedStr = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
      if (cachedStr) {
        const cached = JSON.parse(cachedStr) as { users: User[]; ts: number }
        setUsers(cached.users || [])
        setLoading(false)
        if (autoDefaultToCurrentUser && !initializedRef.current && (!value || value === 0) && currentUser?.id) {
          initializedRef.current = true
          onValueChange(currentUser.id)
        }
        if (onUsersLoaded) onUsersLoaded(cached.users || [])
      }
    } catch {}

    const loadUsers = async () => {
      try {
        setLoadFailed(false)
        const fetched = currentClinic?.id ? await getUsersByClinic(currentClinic.id) : await getAllUsers()
        setUsers(fetched)
        if (onUsersLoaded) onUsersLoaded(fetched)
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.setItem(key, JSON.stringify({ users: fetched, ts: Date.now() }))
          } catch {}
        }
        if (autoDefaultToCurrentUser && !initializedRef.current && (!value || value === 0) && currentUser?.id) {
          initializedRef.current = true
          onValueChange(currentUser.id)
        }
      } catch (error) {
        console.error('Error loading users:', error)
        setLoadFailed(true)
      } finally {
        setLoading(false)
      }
    }
    loadUsers()
  }, [usersProp, currentClinic?.id, currentUser?.id, autoDefaultToCurrentUser, attempt])

  if (loading) {
    return (
      <Select
        value={value && value > 0 ? value.toString() : ''}
        onValueChange={() => {}}
        disabled
        dir={dir}
      >
        <SelectTrigger className="w-full" aria-labelledby={ariaLabelledby}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent />
      </Select>
    )
  }

  return (
    <Select
      value={value && value > 0 ? value.toString() : ""}
      onValueChange={(stringValue) => onValueChange(parseInt(stringValue))}
      disabled={disabled}
      dir={dir}
    >
      <SelectTrigger disabled={disabled} aria-labelledby={ariaLabelledby}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {loadFailed && users.length === 0 && <LoadError onRetry={() => setAttempt(current => current + 1)} />}
        {users.map((user) => (
          <SelectItem key={user.id} value={user.id!.toString()}>
            {user.full_name || user.username}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
