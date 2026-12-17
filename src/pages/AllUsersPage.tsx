import { ClinicFilterDefault } from "@/components/column-filter"
import React, { useState, useEffect } from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { SiteHeader } from "@/components/site-header"
import { ListPageHeader } from "@/components/list-page-header"
import { UsersTable } from "@/components/users-table"
import { LoadError } from "@/components/LoadError"
import { UserModal } from "@/components/UserModal"
import { getPaginatedUsers } from "@/lib/db/users-db"
import { User } from "@/lib/db/schema-interface"
import { useUser } from "@/contexts/UserContext"
import { ROLE_LEVELS, isRoleAtLeast } from "@/lib/role-levels"
import { ALL_FILTER_VALUE } from "@/lib/table-filters"
import { TABLE_SEARCH_DEBOUNCE_MS, buildTableSearch, useLatestTableSearchRequest } from "@/lib/list-page-search"
import { parseSortSearch, sortToOrder, sortToSearch } from "@/lib/table-sorting"
import { parseColumnFilters, serializeColumnFilters } from "@/lib/column-filters"
import { deferPaginationTotal } from "@/lib/deferred-pagination"

interface UserWithClinic extends User {
  clinic_name?: string
}

export default function AllUsersPage() {
  const search = useSearch({ from: "/users" })
  const navigate = useNavigate()
  const { currentUser, currentClinic } = useUser()
  const [users, setUsers] = useState<UserWithClinic[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [pageSize] = useState(25)
  const [total, setTotal] = useState<number | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [isUserModalOpen, setIsUserModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<UserWithClinic | null>(null)
  const [searchInput, setSearchInput] = useState(search.q)
  const { startSearchRequest, updateLatestSearch } = useLatestTableSearchRequest(searchInput)
  const activeSort = React.useMemo(() => parseSortSearch(search.sort, { key: "id", direction: "desc" }), [search.sort])
  const columnFilters = React.useMemo(() => parseColumnFilters(search.filters), [search.filters])
  const defaultClinicId = search.clinicScope === "current" ? currentClinic?.id : undefined

  useEffect(() => {
    updateLatestSearch(search.q)
    setSearchInput((current) => (current.trim() === search.q ? current : search.q))
  }, [search.q, updateLatestSearch])

  const handleSearchInputChange = (value: string) => {
    updateLatestSearch(value)
    setSearchInput(value)
  }

  const buildSearchState = (
    overrides?: Partial<{
      q: string
      page: number
      role: string
      clinicScope: string
      sort: string
      filters: string
    }>
  ) =>
    buildTableSearch(
      {
        q: searchInput.trim(),
        page: search.page,
        role: search.role,
        clinicScope: search.clinicScope,
        sort: search.sort,
        filters: search.filters,
        ...overrides
      },
      {
        q: "",
        page: 1,
        role: ALL_FILTER_VALUE,
        clinicScope: ALL_FILTER_VALUE,
        sort: "",
        filters: ""
      }
    )

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() === search.q) return
      navigate({
        to: "/users",
        search: buildSearchState({ q: searchInput.trim(), page: 1 })
      })
    }, TABLE_SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [navigate, search.q, searchInput])

  const loadUsers = async () => {
    const canCommit = startSearchRequest(search.q)
    try {
      setLoading(true)
      setLoadFailed(false)
      setTotal(null)
      const offset = (search.page - 1) * pageSize
      const paginationOptions = {
        limit: pageSize,
        offset,
        order: sortToOrder(activeSort, "id_desc"),
        q: search.q || undefined,
        roleLevel: search.role !== ALL_FILTER_VALUE ? Number(search.role) : undefined,
        clinic_id: columnFilters.clinic === undefined ? defaultClinicId : undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false
      }
      const { items, hasMore: nextHasMore } = await getPaginatedUsers(paginationOptions)
      if (!canCommit()) return
      setUsers(items as UserWithClinic[])
      setHasMore(nextHasMore)
      deferPaginationTotal(
        () => getPaginatedUsers({ ...paginationOptions, countOnly: true }),
        canCommit,
        setTotal
      )
    } catch (error) {
      console.error("Error loading users:", error)
      if (canCommit()) setLoadFailed(true)
    } finally {
      if (canCommit()) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    loadUsers()
  }, [
    activeSort,
    currentClinic?.id,
    pageSize,
    search.clinicScope,
    search.page,
    search.q,
    search.role,
    search.filters,
    startSearchRequest
  ])

  const handleUserDeleted = (userId: number) => {
    setUsers((prevUsers) => prevUsers.filter((user) => user.id !== userId))
    if (users.length === 1 && search.page > 1) {
      navigate({
        to: "/users",
        search: buildSearchState({ page: search.page - 1 })
      })
      return
    }
    setTotal((prevTotal) => (prevTotal === null ? null : Math.max(0, prevTotal - 1)))
  }

  const handleUserDeleteFailed = () => {
    loadUsers()
  }

  const handleUserUpdated = (updatedUser: UserWithClinic) => {
    setUsers((prevUsers) => prevUsers.map((user) => (user.id === updatedUser.id ? updatedUser : user)))
  }

  const handleUserUpdateFailed = () => {
    loadUsers()
  }

  const handleNewUser = () => {
    setEditingUser(null)
    setIsUserModalOpen(true)
  }

  const handleEditUser = (user: UserWithClinic) => {
    setEditingUser(user)
    setIsUserModalOpen(true)
  }

  const handleUserModalClose = () => {
    setIsUserModalOpen(false)
    setEditingUser(null)
  }

  const handleUserChange = () => {
    loadUsers()
  }

  // Check if current user can manage users
  const canManageUsers = isRoleAtLeast(currentUser?.role_level, ROLE_LEVELS.manager)

  if (!canManageUsers) {
    return (
      <>
        <SiteHeader title="משתמשים" />
        <div className="flex flex-1 flex-col p-4 lg:p-6" dir="rtl" style={{ scrollbarWidth: "none" }}>
          <div className="text-muted-foreground text-center">אין לך הרשאה לצפות במשתמשים</div>
        </div>
      </>
    )
  }

  return (
    <>
      <SiteHeader title="משתמשים" />
      <div className="flex flex-1 flex-col p-4 lg:p-6" dir="rtl" style={{ scrollbarWidth: "none" }}>
        <div className="@container/main flex flex-col gap-2">
          <div className="flex flex-col gap-2 md:gap-0">
            <ListPageHeader title="כל המשתמשים" description="משתמשים, תפקידים והרשאות במרפאה" />

            <ClinicFilterDefault clinicId={defaultClinicId}>
            {loadFailed ? <LoadError onRetry={() => void loadUsers()} /> : <UsersTable
              data={users}
              onUserDeleted={handleUserDeleted}
              onUserDeleteFailed={handleUserDeleteFailed}
              onUserUpdated={handleUserUpdated}
              onUserUpdateFailed={handleUserUpdateFailed}
              onNewUser={handleNewUser}
              onEditUser={handleEditUser}
              loading={loading}
              searchQuery={searchInput}
              onSearchChange={handleSearchInputChange}
              serverFiltered={true}
              roleFilter={search.role}
              onRoleFilterChange={(value) =>
                navigate({
                  to: "/users",
                  search: buildSearchState({ role: value, page: 1 })
                })
              }
              columnFilters={columnFilters}
              onColumnFiltersChange={(filters) =>
                navigate({
                  to: "/users",
                  search: buildSearchState({ filters: serializeColumnFilters(filters), page: 1 }),
                })
              }
              sort={activeSort}
              onSortChange={(sort) =>
                navigate({
                  to: "/users",
                  search: buildSearchState({
                    sort: sortToSearch(sort),
                    page: 1
                  })
                })
              }
              hideNewButton={false}
              pagination={{
                page: search.page,
            pageSize,
            total,
            hasMore,
                setPage: (page) =>
                  navigate({
                    to: "/users",
                    search: buildSearchState({ page })
                  })
              }}
            />}
            </ClinicFilterDefault>

            <div className="h-12"></div>
          </div>
        </div>
      </div>

      <UserModal
        isOpen={isUserModalOpen}
        onClose={handleUserModalClose}
        editingUser={editingUser as any}
        currentUser={currentUser as any}
        onUserSaved={() => loadUsers()}
        onUserUpdated={() => loadUsers()}
      />
    </>
  )
}
