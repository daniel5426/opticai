import { affectsFamily } from "@/lib/record-changes";
import { ClientSearchFields } from "@/components/client-search-fields";
import { clientSearchExportFields, clientSearchUrlValues, hasClientSearch, tableSearchKey, useClientSearchFields } from "@/lib/client-search-fields";
import { TableExportProvider } from "@/components/table-export/context";
import { ClinicFilterDefault } from "@/components/column-filter"
import { useCompanyClinicFilter } from "@/hooks/client/useCompanyClinicFilter"
import React, { useState, useEffect } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site-header";
import { getPaginatedFiles } from "@/lib/db/files-db";
import { File } from "@/lib/db/schema-interface";
import { FilesTable } from "@/components/files-table";
import { useUser } from "@/contexts/UserContext";
import { ALL_FILTER_VALUE } from "@/lib/table-filters";
import {
  TABLE_SEARCH_DEBOUNCE_MS,
  buildTableSearch,
  useLatestTableSearchRequest,
} from "@/lib/list-page-search";
import {
  parseSortSearch,
  sortToOrder,
  sortToSearch,
} from "@/lib/table-sorting";
import { parseColumnFilters, serializeColumnFilters } from "@/lib/column-filters";
import { deferPaginationTotal } from "@/lib/deferred-pagination";

export default function AllFilesPage() {
  const { currentClinic } = useUser();
  const search = useSearch({ from: "/files" });
  const navigate = useNavigate();
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pageSize] = useState(25);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [searchInput, setSearchInput] = useState(search.q);
  const committedClientSearch = React.useMemo(
    () => ({ firstName: search.firstName ?? "", lastName: search.lastName ?? "", idNumber: search.idNumber ?? "", phone: search.phone ?? "" }),
    [search.firstName, search.lastName, search.idNumber, search.phone]
  );
  const clientSearch = useClientSearchFields(committedClientSearch, (fields) =>
    void navigate({ to: "/files", search: buildSearchState({ ...clientSearchUrlValues(fields), page: 1 }) })
  );
  const { startSearchRequest, updateLatestSearch } =
    useLatestTableSearchRequest(tableSearchKey(searchInput, clientSearch.values));
  const activeSort = React.useMemo(
    () =>
      parseSortSearch(search.sort, { key: "upload_date", direction: "desc" }),
    [search.sort],
  );
  const columnFilters = React.useMemo(() => parseColumnFilters(search.filters), [search.filters]);
  const clinicFilter = useCompanyClinicFilter(false, columnFilters.clinic);

  useEffect(() => {
    updateLatestSearch(tableSearchKey(search.q, committedClientSearch));
    setSearchInput((current) => (current.trim() === search.q ? current : search.q));
  }, [search.q, committedClientSearch, updateLatestSearch]);

  const handleSearchInputChange = (value: string) => {
    updateLatestSearch(tableSearchKey(value, clientSearch.values));
    setSearchInput(value);
  };

  const buildSearchState = (
    overrides?: Partial<{
      firstName: string;
      lastName: string;
      idNumber: string;
      phone: string;
      q: string;
      page: number;
      fileCategory: string;
      sort: string;
      filters: string;
    }>,
  ) =>
    buildTableSearch(
      {
        q: searchInput.trim(),
        ...committedClientSearch,
        page: search.page,
        fileCategory: search.fileCategory,
        sort: search.sort,
        filters: search.filters,
        ...overrides,
      },
      {
        q: "",
        page: 1,
        fileCategory: ALL_FILTER_VALUE,
        sort: "",
        filters: "",
      },
    );

  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() === search.q) return;
      navigate({
        to: "/files",
        search: buildSearchState({ q: searchInput.trim(), page: 1 }),
      });
    }, TABLE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [navigate, search.q, searchInput, committedClientSearch]);

  const loadFiles = async (background = false) => {
    const canCommit = startSearchRequest(tableSearchKey(search.q, committedClientSearch));
    try {
      if (!background) setLoading(true);
      setTotal(null);
      const offset = (search.page - 1) * pageSize;
      const paginationOptions = {
        limit: pageSize,
        offset,
        order: sortToOrder(activeSort, "upload_date_desc"),
        q: search.q || undefined,
        clientFields: committedClientSearch,
        fileCategory:
          search.fileCategory !== ALL_FILTER_VALUE
            ? search.fileCategory
            : undefined,
        columnFilters: search.filters || undefined,
        includeTotal: false,
      };
      const { items, hasMore: nextHasMore } = await getPaginatedFiles(clinicFilter.clinicId, paginationOptions);
      if (!canCommit()) return;
      setFiles(items);
      setLoadFailed(false);
      setHasMore(nextHasMore);
      deferPaginationTotal(
        () => getPaginatedFiles(clinicFilter.clinicId, { ...paginationOptions, countOnly: true }),
        canCommit,
        setTotal,
      );
    } catch (error) {
      console.error("Error loading files:", error);
      // Rows of an earlier search must not stand in for this one. A failed background refresh keeps what is shown.
      if (canCommit() && (!background || loading)) {
        setFiles([]);
        setHasMore(false);
        setLoadFailed(true);
      }
    } finally {
      if (canCommit()) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (currentClinic) {
      loadFiles();
    }
  }, [
    activeSort,
    currentClinic,
    clinicFilter.clinicId,
    pageSize,
    search.fileCategory,
    search.page,
    search.q,
    committedClientSearch,
    search.filters,
    startSearchRequest,
  ]);

  useEffect(() => {
    const handleFilesChanged = () => {
      void loadFiles();
    };
    window.addEventListener("filesChanged", handleFilesChanged);
    return () => window.removeEventListener("filesChanged", handleFilesChanged);
  }, [loadFiles]);

  const handleFileDeleted = (deletedFileId: number) => {
    setFiles((prevFiles) =>
      prevFiles.filter((file) => file.id !== deletedFileId),
    );
    // Move to previous page if we deleted the last item on the current page
    if (files.length === 1 && search.page > 1) {
      navigate({
        to: "/files",
        search: buildSearchState({ page: search.page - 1 }),
      });
    } else {
      setTotal((prev) => (prev === null ? null : Math.max(0, prev - 1)));
    }
  };

  const handleFileDeleteFailed = () => {
    loadFiles();
  };

  const handleFileUpdated = (updatedFile: File) => {
    setFiles((prevFiles) =>
      prevFiles.map((file) =>
        file.id === updatedFile.id ? updatedFile : file,
      ),
    );
  };

  useEffect(() => {
    const refresh = (event: Event) => { if (affectsFamily(event, "files")) void loadFiles(true) }
    window.addEventListener("prysm:client-records-changed", refresh)
    return () => window.removeEventListener("prysm:client-records-changed", refresh)
  }, [loadFiles])

  return (
    <TableExportProvider value={{ table: "files", clinicId: clinicFilter.clinicId, sort: sortToOrder(activeSort, "upload_date_desc"), clientFields: clientSearchExportFields(committedClientSearch) }}>
    <ClinicFilterDefault clinicId={clinicFilter.currentClinicId}>
      <SiteHeader title="מסמכים" />
      <div
        className="flex h-full min-h-0 flex-1 flex-col p-4 lg:p-6"
        dir="rtl"
        style={{ scrollbarWidth: "none" }}
      >
        <FilesTable
          data={files}
          clientId={0}
          onFileUploaded={loadFiles}
          onFileUpdated={handleFileUpdated}
          onFileDeleted={handleFileDeleted}
          onFileDeleteFailed={handleFileDeleteFailed}
          searchQuery={searchInput}
          onSearchChange={handleSearchInputChange}
          searchFields={<ClientSearchFields values={clientSearch.values} onChange={clientSearch.setField} />}
          searchFieldsActive={hasClientSearch(clientSearch.values)}
          onResetSearchFields={clientSearch.clear}
          serverFiltered={true}
          fillHeight
          fileCategoryFilter={search.fileCategory}
          onFileCategoryFilterChange={(value) =>
            navigate({
              to: "/files",
              search: buildSearchState({ fileCategory: value, page: 1 }),
            })
          }
          columnFilters={columnFilters}
          onColumnFiltersChange={(filters) =>
            navigate({
              to: "/files",
              search: buildSearchState({ filters: serializeColumnFilters(filters), page: 1 }),
            })
          }
          sort={activeSort}
          onSortChange={(sort) =>
            navigate({
              to: "/files",
              search: buildSearchState({ sort: sortToSearch(sort), page: 1 }),
            })
          }
          loading={loading}
          onRetryLoad={loadFailed ? () => void loadFiles() : undefined}
          pagination={{
            page: search.page,
            pageSize,
            total,
            hasMore,
            setPage: (page) =>
              navigate({
                to: "/files",
                search: buildSearchState({ page }),
              }),
          }}
        />
      </div>
    </ClinicFilterDefault>
    </TableExportProvider>
  );
}
