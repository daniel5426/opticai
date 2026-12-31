import { useTranslation } from "react-i18next";
import { useAppLocale } from "@/localization/use-app-locale";
import React, { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  DndContext,
  DragEndEvent,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CustomModal } from "@/components/ui/custom-modal";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { ChevronDown, ChevronLeft, Plus, Trash2 } from "lucide-react";
import type { ExamLayout, ExamLayoutActivations } from "@/lib/db/schema-interface";
import { ActiveColumnFilters, ColumnFiltersProvider } from "@/components/column-filter";
import { ClinicTableHead } from "@/components/RecordClinicColumn";
import type { ColumnFilters } from "@/lib/column-filters";
import {
  bulkDeleteExamLayouts,
  createExamLayoutGroup,
  deleteExamLayout,
  reorderExamLayouts,
} from "@/lib/db/exam-layouts-db";
import { TableFiltersBar } from "@/components/table-filters-bar";
import { ALL_FILTER_VALUE } from "@/lib/table-filters";
import { DateSearchHelper } from "@/lib/date-search-helper";

type LayoutNode = ExamLayout & { children?: LayoutNode[] };
type LayoutClinic = { id: number; name: string };
type VisibleLayoutClinic = LayoutClinic & { canChangeActivation: boolean };

interface FlattenedNode {
  node: LayoutNode;
  depth: number;
  parentId: number | null;
  index: number;
}

interface ExamLayoutsTableProps {
  data: LayoutNode[];
  clinicId?: number;
  clinics: VisibleLayoutClinic[];
  clinicOptions: LayoutClinic[];
  activations?: ExamLayoutActivations;
  onActivationChange: (layoutId: number, clinicId: number, active: boolean) => Promise<void>;
  columnFilters: ColumnFilters;
  onColumnFiltersChange: (filters: ColumnFilters) => void;
  onRefresh: () => void;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  typeFilter?: string;
  onTypeFilterChange?: (value: string) => void;
}

function cloneTree(nodes: LayoutNode[]) {
  return JSON.parse(JSON.stringify(nodes)) as LayoutNode[];
}

function detachNode(
  nodes: LayoutNode[],
  id: number,
): { node: LayoutNode | null } {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.id === id) {
      const [removed] = nodes.splice(i, 1);
      return { node: removed };
    }
    if (node.children && node.children.length) {
      const result = detachNode(node.children, id);
      if (result.node) {
        if (node.children.length === 0) {
          delete node.children;
        }
        return result;
      }
    }
  }
  return { node: null };
}

function insertNode(
  nodes: LayoutNode[],
  node: LayoutNode,
  parentId: number | null,
  index: number,
) {
  if (!parentId) {
    if (index >= nodes.length) {
      nodes.push(node);
    } else {
      nodes.splice(index, 0, node);
    }
    return;
  }
  for (const current of nodes) {
    if (current.id === parentId) {
      const list = current.children
        ? current.children
        : (current.children = []);
      if (index >= list.length) {
        list.push(node);
      } else {
        list.splice(index, 0, node);
      }
      return;
    }
    if (current.children && current.children.length) {
      insertNode(current.children, node, parentId, index);
    }
  }
}

function moveNode(
  nodes: LayoutNode[],
  id: number,
  parentId: number | null,
  index: number,
) {
  const cloned = cloneTree(nodes);
  const { node } = detachNode(cloned, id);
  if (!node) {
    return nodes;
  }
  insertNode(cloned, node, parentId, index);
  return cloned;
}

function flattenTree(
  nodes: LayoutNode[],
  expanded: Set<number>,
  depth = 0,
  parentId: number | null = null,
): FlattenedNode[] {
  const items: FlattenedNode[] = [];
  nodes.forEach((node, index) => {
    if (!node.id) {
      return;
    }
    items.push({
      node,
      depth,
      parentId,
      index,
    });
    if (node.children && node.children.length && expanded.has(node.id)) {
      items.push(...flattenTree(node.children, expanded, depth + 1, node.id));
    }
  });
  return items;
}

function findNode(nodes: LayoutNode[], id: number): LayoutNode | null {
  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }
    if (node.children && node.children.length) {
      const found = findNode(node.children, id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function hasDescendant(node: LayoutNode, id: number): boolean {
  if (!node.children) {
    return false;
  }
  for (const child of node.children) {
    if (child.id === id) {
      return true;
    }
    if (hasDescendant(child, id)) {
      return true;
    }
  }
  return false;
}

function isDescendant(
  nodes: LayoutNode[],
  rootId: number,
  searchId: number,
): boolean {
  const root = findNode(nodes, rootId);
  if (!root) {
    return false;
  }
  return hasDescendant(root, searchId);
}

function collectReorderPayload(
  nodes: LayoutNode[],
  parentId: number | null = null,
) {
  const items: {
    id: number;
    sort_index: number;
    parent_layout_id: number | null;
  }[] = [];
  nodes.forEach((node, index) => {
    if (!node.id) {
      return;
    }
    items.push({
      id: node.id,
      sort_index: index + 1,
      parent_layout_id: parentId,
    });
    if (node.children && node.children.length) {
      items.push(...collectReorderPayload(node.children, node.id));
    }
  });
  return items;
}

function SortableRow({
  item,
  isSelected,
  isExpanded,
  onToggleExpand,
  onSelectChange,
  onRowClick,
  onActiveChange,
  onDelete,
  clinics,
  activation,
  pendingClinics,
  activeId,
}: {
  item: FlattenedNode;
  isSelected: boolean;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onSelectChange: (value: boolean) => void;
  onRowClick: () => void;
  onActiveChange: (clinicId: number, value: boolean) => void;
  onDelete: (event: React.MouseEvent) => void;
  clinics: VisibleLayoutClinic[];
  activation?: Record<number, boolean>;
  pendingClinics?: Record<number, boolean>;
  activeId: number | null;
}) {
  const { t } = useTranslation();
  const { locale } = useAppLocale();
  const {
    attributes,
    isDragging,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({
    id: item.node.id!,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const isGroup = Boolean(item.node.is_group);

  const typeMap: Record<string, string> = {
    global: t("examLayoutCatalog.types.global"),
    glass: t("examLayoutCatalog.types.glass"),
    "contact lens": t("examLayoutCatalog.types.contacts"),
  };
  const isInactive = clinics.length > 0 && clinics.every(clinic => activation?.[clinic.id] === false);
  return (
    <TableRow
      ref={setNodeRef}
      style={style}
      data-state={isDragging ? "dragging" : undefined}
      className={`relative transition-colors ${isInactive ? "bg-muted/20 text-muted-foreground opacity-60" : ""} ${isDragging ? "opacity-70" : ""} ${activeId === item.node.id ? "ring-primary ring-1" : ""}`}
      onClick={() => {
        if (isGroup) {
          onToggleExpand();
        } else {
          onRowClick();
        }
      }}
    >
      <TableCell className="w-12">
        <div className="flex items-center justify-center">
          <Checkbox
            checked={isSelected}
            onCheckedChange={(value) => {
              onSelectChange(Boolean(value));
            }}
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      </TableCell>
      <TableCell>
        <div
          className="flex items-center gap-2"
          style={{ paddingInlineStart: `${item.depth * 1.5}rem` }}
        >
          <span
            className="cursor-grab font-medium select-none active:cursor-grabbing"
            {...listeners}
            {...attributes}
          >
            {item.node.name}
          </span>
          {item.node.is_group ? (
            <span className="text-muted-foreground text-xs">
              {(item.node.children && item.node.children.length) || 0} פריסות
            </span>
          ) : null}

          {item.node.is_group ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToggleExpand();
              }}
              className="text-muted-foreground flex h-6 w-6 items-center justify-center rounded-md transition-colors"
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </button>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="text-start">
        {item.node.type ? typeMap[item.node.type] || item.node.type : "—"}
      </TableCell>
      <TableCell className="text-start">
        {item.node.created_at
          ? new Date(item.node.created_at).toLocaleDateString(locale)
          : ""}
      </TableCell>
      <TableCell className="text-start">
        {item.node.updated_at
          ? new Date(item.node.updated_at).toLocaleDateString(locale)
          : ""}
      </TableCell>
      <TableCell>
        {clinics.map(clinic => (
          <div className="flex h-8 items-center" key={clinic.id}>{clinic.name}</div>
        ))}
      </TableCell>
      <TableCell>
        {clinics.map(clinic => (
          <div className="flex h-8 items-center" key={clinic.id}>
            {activation?.[clinic.id] === undefined ? "—" : (
              <Switch
                checked={activation[clinic.id]}
                disabled={pendingClinics?.[clinic.id] || !clinic.canChangeActivation}
                onCheckedChange={(value) => onActiveChange(clinic.id, value)}
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                aria-label={t("examLayoutCatalog.activationLabel", { name: item.node.name, clinic: clinic.name })}
              />
            )}
          </div>
        ))}
      </TableCell>
      <TableCell className="w-[140px] text-start">
        <div className="flex items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 p-1 text-red-500 hover:bg-red-50 hover:text-red-700"
            onClick={onDelete}
            title="מחק פריסה"
            disabled={Object.values(pendingClinics ?? {}).some(Boolean)}
          >
            <Trash2 className="h-5 w-5" />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

export function ExamLayoutsTable({
  data,
  clinicId,
  clinics,
  clinicOptions,
  activations,
  onActivationChange,
  columnFilters,
  onColumnFiltersChange,
  onRefresh,
  searchQuery: externalSearchQuery,
  onSearchChange,
  typeFilter: externalTypeFilter,
  onTypeFilterChange,
}: ExamLayoutsTableProps) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { direction } = useAppLocale();
  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const [selectedType, setSelectedType] = useState<string>(ALL_FILTER_VALUE);
  const [localData, setLocalData] = useState<LayoutNode[]>(data);
  const [pendingActivations, setPendingActivations] = useState<ExamLayoutActivations>({});
  const [activeId, setActiveId] = useState<number | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [layoutToDelete, setLayoutToDelete] = useState<LayoutNode | null>(null);
  const [isGrouping, setIsGrouping] = useState(false);
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const searchQuery =
    externalSearchQuery !== undefined
      ? externalSearchQuery
      : internalSearchQuery;
  const typeFilter = externalTypeFilter ?? selectedType;

  React.useEffect(() => {
    setLocalData(data);
    // A deleted layout must not stay selected: the server refuses a bulk delete that names a missing one.
    setSelectedIds((current) => {
      const existing = [...current].filter((id) => findNode(data, id));
      return existing.length === current.size ? current : new Set(existing);
    });
  }, [data]);

  const handleSearchChange = (value: string) => {
    if (onSearchChange) {
      onSearchChange(value);
      return;
    }
    setInternalSearchQuery(value);
  };

  const handleTypeFilterChange = (value: string) => {
    if (onTypeFilterChange) {
      onTypeFilterChange(value);
      return;
    }
    setSelectedType(value);
  };

  const noClinicsSelected = Array.isArray(columnFilters.clinic) && clinics.length === 0;
  const filteredData = useMemo(() => {
    if (noClinicsSelected) return [];
    const filter = (nodes: LayoutNode[]): LayoutNode[] => {
      return nodes
        .map((node) => {
          const matchesType =
            typeFilter === ALL_FILTER_VALUE ||
            node.is_group ||
            node.type === typeFilter;
          const searchMatches = !searchQuery.trim()
            ? true
            : node.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
              DateSearchHelper.matchesDate(searchQuery, node.created_at) ||
              DateSearchHelper.matchesDate(searchQuery, node.updated_at);

          if (matchesType && searchMatches) {
            return node;
          }
          if (node.children && node.children.length) {
            const filteredChildren = filter(node.children);
            if (filteredChildren.length) {
              return {
                ...node,
                children: filteredChildren,
              };
            }
          }
          return null;
        })
        .filter(Boolean) as LayoutNode[];
    };
    return filter(localData);
  }, [localData, searchQuery, typeFilter, noClinicsSelected]);

  const flattenedAll = useMemo(() => {
    return flattenTree(localData, expandedIds);
  }, [localData, expandedIds]);

  const flattenedDisplay = useMemo(() => {
    return flattenTree(filteredData, expandedIds);
  }, [filteredData, expandedIds]);

  const handleCreateNew = () => {
    const layoutCount = flattenedAll.length + 1;
    navigate({
      to: "/exam-layouts/new",
      search: { name: `פריסה ${layoutCount}` },
    });
  };

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelection = (id: number, selected: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (selected) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  const persistReorder = async (tree: LayoutNode[]) => {
    const items = collectReorderPayload(tree);
    if (!items.length) {
      return;
    }
    try {
      const response = await reorderExamLayouts({
        clinic_id: clinicId || undefined,
        items: items.map((item) => ({
          id: item.id,
          sort_index: item.sort_index,
          parent_layout_id: item.parent_layout_id,
        })),
      });
      if (response.length) {
        setLocalData(response as LayoutNode[]);
      }
      onRefresh();
    } catch (error) {
      onRefresh();
      throw error;
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(Number(event.active.id));
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over) {
      return;
    }
    if (searchQuery.trim()) {
      toast.error("נקה את החיפוש לפני סידור הפריסות");
      return;
    }
    const activeIdValue = Number(active.id);
    const overIdValue = Number(over.id);
    if (activeIdValue === overIdValue) {
      return;
    }
    const activeItem = flattenedAll.find(
      (item) => item.node.id === activeIdValue,
    );
    const overItem = flattenedAll.find((item) => item.node.id === overIdValue);
    if (!activeItem || !overItem) {
      return;
    }
    let targetParent: number | null;
    const activeIndex = flattenedAll.findIndex(
      (item) => item.node.id === activeIdValue,
    );
    const overIndex = flattenedAll.findIndex(
      (item) => item.node.id === overIdValue,
    );
    let targetIndex: number;
    if (overItem.node.is_group) {
      const sameGroup = activeItem.parentId === overItem.node.id;
      const movingBeforeGroup = sameGroup && overIndex < activeIndex;
      if (movingBeforeGroup) {
        targetParent = overItem.parentId ?? null;
        targetIndex = overItem.index;
      } else {
        targetParent = overItem.node.id!;
        targetIndex = overItem.node.children
          ? overItem.node.children.length
          : 0;
      }
    } else {
      targetParent = overItem.parentId;
      targetIndex = overItem.index;
      const sameParent = activeItem.parentId === targetParent;
      if (sameParent && overIndex > activeIndex) {
        targetIndex = overItem.index;
      }
    }
    if (targetParent === activeIdValue) {
      return;
    }
    if (targetParent && isDescendant(localData, activeIdValue, targetParent)) {
      toast.error("לא ניתן לסדר קבוצה בתוך עצמה");
      return;
    }
    const currentParent = activeItem.parentId;
    if (currentParent === targetParent && activeItem.index === targetIndex) {
      return;
    }
    const nextTree = moveNode(
      localData,
      activeIdValue,
      targetParent ?? null,
      targetIndex,
    );
    setLocalData(nextTree);
    try {
      await persistReorder(nextTree);
      toast.success("הסדר נשמר");
    } catch (error) {
      console.error("Error reordering layouts", error);
      toast.error("שגיאה בשמירת הסדר");
      onRefresh();
    }
  };

  const handleSetActive = async (layoutId: number, targetClinicId: number, active: boolean) => {
    if (pendingActivations[layoutId]?.[targetClinicId]) return;
    const setPending = (pending: boolean) => setPendingActivations(current => ({
      ...current,
      [layoutId]: { ...current[layoutId], [targetClinicId]: pending },
    }));
    setPending(true);
    try {
      await onActivationChange(layoutId, targetClinicId, active);
      toast.success(t(active ? "examLayoutCatalog.enabled" : "examLayoutCatalog.disabled"));
    } catch (error) {
      console.error("Error updating layout active state", error);
      toast.error(t("examLayoutCatalog.activationError"));
    } finally {
      setPending(false);
    }
  };

  const handleDeleteLayout = (
    layoutId: number | undefined,
    event: React.MouseEvent,
  ) => {
    event.stopPropagation();
    if (!layoutId) {
      return;
    }
    const node = findNode(localData, layoutId);
    if (!node) {
      return;
    }
    setLayoutToDelete(node);
    setIsDeleteModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!layoutToDelete || !layoutToDelete.id) {
      return;
    }
    setIsDeleting(true);
    try {
      const success = await deleteExamLayout(layoutToDelete.id);
      if (success) {
        toast.success("הפריסה נמחקה");
        onRefresh();
      } else {
        toast.error("שגיאה במחיקה");
        // It may be gone already: deleted by somebody else, or the answer was lost.
        onRefresh();
      }
    } catch (error) {
      console.error("Error deleting layout", error);
      toast.error("שגיאה במחיקה");
    } finally {
      setIsDeleting(false);
      setLayoutToDelete(null);
      setIsDeleteModalOpen(false);
    }
  };

  const handleBulkDeleteConfirm = async () => {
    if (!selectedIds.size) {
      setIsBulkDeleteModalOpen(false);
      return;
    }
    setIsBulkDeleting(true);
    try {
      await bulkDeleteExamLayouts({
        clinic_id: clinicId,
        layout_ids: Array.from(selectedIds),
      });
      toast.success("הפריסות שנבחרו הוסרו");
      setSelectedIds(new Set());
      onRefresh();
    } catch (error) {
      console.error("Error deleting layouts", error);
      toast.error("שגיאה במחיקת פריסות");
      onRefresh();
    } finally {
      setIsBulkDeleting(false);
      setIsBulkDeleteModalOpen(false);
    }
  };

  const handleOpenGroupModal = () => {
    const selected = flattenedAll.filter((item) =>
      selectedIds.has(item.node.id!),
    );
    const includesGroup = selected.some((item) => item.node.is_group);
    if (includesGroup) {
      toast.error("לא ניתן לקבץ פריסות הכוללות קבוצה קיימת");
      return;
    }
    const defaultName = `קבוצה ${Date.now()}`;
    setGroupName(defaultName);
    setIsGroupModalOpen(true);
  };

  const handleGroupConfirm = async () => {
    if (!groupName.trim() || selectedIds.size < 2) {
      toast.error("יש להזין שם ולבחור לפחות שתי פריסות");
      return;
    }
    setIsGrouping(true);
    try {
      const selected = flattenedAll.filter((item) =>
        selectedIds.has(item.node.id!),
      );
      await createExamLayoutGroup({
        clinic_id: clinicId,
        name: groupName.trim(),
        layout_ids: selected.map((item) => item.node.id!) || [],
      });
      toast.success("הקבוצה נוצרה");
      setSelectedIds(new Set());
      setGroupName("");
      setIsGroupModalOpen(false);
      onRefresh();
    } catch (error) {
      console.error("Error creating group", error);
      toast.error("שגיאה ביצירת קבוצה");
    } finally {
      setIsGrouping(false);
    }
  };

  return (
    <ColumnFiltersProvider
      filters={columnFilters}
      onChange={onColumnFiltersChange}
      definitions={[{
        key: "clinic",
        label: t("companyClients.clinic"),
        kind: "options",
        options: clinicOptions.map(clinic => ({ value: String(clinic.id), label: clinic.name })),
      }]}
    >
    <div className="mb-10 space-y-2.5" dir={direction}>
      <TableFiltersBar
        searchValue={searchQuery}
        onSearchChange={handleSearchChange}
        searchPlaceholder={t("examLayoutCatalog.search")}
        filterSummary={<ActiveColumnFilters />}
        filters={[
          {
            key: "type",
            value: typeFilter,
            onChange: handleTypeFilterChange,
            placeholder: t("examLayoutCatalog.type"),
            options: [
              { value: ALL_FILTER_VALUE, label: t("examLayoutCatalog.types.all") },
              { value: "global", label: t("examLayoutCatalog.types.global") },
              { value: "glass", label: t("examLayoutCatalog.types.glass") },
              { value: "contact lens", label: t("examLayoutCatalog.types.contacts") },
            ],
            widthClassName: "w-[160px]",
          },
        ]}
        hasActiveFilters={
          Boolean(searchQuery.trim()) || typeFilter !== ALL_FILTER_VALUE
        }
        onReset={() => {
          handleSearchChange("");
          handleTypeFilterChange(ALL_FILTER_VALUE);
        }}
        actions={
          <>
            {selectedIds.size > 0 ? (
              <>
                <Button
                  variant="destructive"
                  onClick={() => setIsBulkDeleteModalOpen(true)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
                <Button
                  onClick={handleOpenGroupModal}
                  disabled={selectedIds.size < 2}
                  className="bg-primary text-primary-foreground"
                >
                  {t("examLayoutCatalog.createGroup")}
                </Button>
              </>
            ) : null}
            <Button
              onClick={handleCreateNew}
              className="bg-card text-card-foreground hover:bg-accent border shadow-none"
            >
              <Plus className="h-4 w-4" />
            </Button>
          </>
        }
      />

      <DndContext
          sensors={sensors}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <Table
            dir={direction}
            containerClassName="max-h-[70vh] overflow-y-auto overscroll-contain"
            containerStyle={{ scrollbarWidth: "none" }}
          >
            <TableHeader className="bg-card sticky top-0 z-10">
              <TableRow>
                <TableHead className="w-12">
                  <div className="flex items-center justify-center">
                    <Checkbox
                      checked={
                        flattenedDisplay.length > 0 &&
                        flattenedDisplay.every((item) =>
                          selectedIds.has(item.node.id!),
                        )
                          ? true
                          : flattenedDisplay.some((item) =>
                                selectedIds.has(item.node.id!),
                              )
                            ? "indeterminate"
                            : false
                      }
                      onCheckedChange={(checked) => {
                        const allVisibleIds = flattenedDisplay.map(
                          (item) => item.node.id!,
                        );
                        if (checked === true) {
                          setSelectedIds(
                            (prev) => new Set([...prev, ...allVisibleIds]),
                          );
                        } else {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            allVisibleIds.forEach((id) => next.delete(id));
                            return next;
                          });
                        }
                      }}
                    />
                  </div>
                </TableHead>
                <TableHead className="text-start">{t("examLayoutCatalog.name")}</TableHead>
                <TableHead className="text-start">{t("examLayoutCatalog.type")}</TableHead>
                <TableHead className="text-start">{t("examLayoutCatalog.created")}</TableHead>
                <TableHead className="text-start">{t("examLayoutCatalog.updated")}</TableHead>
                <ClinicTableHead />
                <TableHead>{t("examLayoutCatalog.active")}</TableHead>
                <TableHead className="w-[140px] text-start"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {flattenedDisplay.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="h-24 text-center">
                    {t("examLayoutCatalog.empty")}
                  </TableCell>
                </TableRow>
              ) : (
                <SortableContext
                  items={flattenedDisplay.map((item) => item.node.id!)}
                >
                  {flattenedDisplay.map((item) => (
                    <SortableRow
                      key={item.node.id}
                      item={item}
                      activeId={activeId}
                      isSelected={selectedIds.has(item.node.id!)}
                      isExpanded={expandedIds.has(item.node.id!)}
                      onToggleExpand={() => toggleExpand(item.node.id!)}
                      onSelectChange={(value) =>
                        toggleSelection(item.node.id!, value)
                      }
                      onActiveChange={(targetClinicId, value) =>
                        handleSetActive(item.node.id!, targetClinicId, value)
                      }
                      onDelete={(event) =>
                        handleDeleteLayout(item.node.id, event)
                      }
                      clinics={clinics}
                      activation={activations?.[item.node.id!]}
                      pendingClinics={pendingActivations[item.node.id!]}
                      onRowClick={() => {
                        navigate({
                          to: "/exam-layouts/$layoutId",
                          params: { layoutId: String(item.node.id) },
                        });
                      }}
                    />
                  ))}
                </SortableContext>
              )}
            </TableBody>
          </Table>
      </DndContext>

      <CustomModal
        isOpen={isDeleteModalOpen}
        onClose={() => !isDeleting && setIsDeleteModalOpen(false)}
        title={t("examLayoutCatalog.deleteTitle")}
        description={t("examLayoutCatalog.deleteFromCompany", { name: layoutToDelete?.name ?? "" })}
        onConfirm={handleDeleteConfirm}
        confirmText={t("delete")}
        className="text-center"
        cancelText={t("cancel")}
        showCloseButton={false}
        isLoading={isDeleting}
      />

      <CustomModal
        isOpen={isBulkDeleteModalOpen}
        onClose={() => !isBulkDeleting && setIsBulkDeleteModalOpen(false)}
        title={t("examLayoutCatalog.bulkDeleteTitle")}
        description={t("examLayoutCatalog.bulkDeleteFromCompany", { count: selectedIds.size })}
        onConfirm={handleBulkDeleteConfirm}
        confirmText={t("delete")}
        className="text-center"
        cancelText={t("cancel")}
        showCloseButton={false}
        isLoading={isBulkDeleting}
      />

      <CustomModal
        isOpen={isGroupModalOpen}
        onClose={() => !isGrouping && setIsGroupModalOpen(false)}
        title="יצירת קבוצה"
        description="הזן שם עבור הקבוצה החדשה"
        onConfirm={handleGroupConfirm}
        confirmText="צור קבוצה"
        className="text-center"
        cancelText={t("cancel")}
        showCloseButton={false}
        isLoading={isGrouping}
      >
        <div className="space-y-4">
          <Input
            placeholder="שם הקבוצה"
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            className="text-center"
          />
          <p className="text-muted-foreground text-sm">
            הקבוצה תכיל {selectedIds.size} פריסות שנבחרו
          </p>
        </div>
      </CustomModal>
    </div>
    </ColumnFiltersProvider>
  );
}
