import { useTranslation } from "react-i18next";
import { askConfirm } from "@/lib/confirm-dialog";
import React, { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { IconPlus, IconEdit, IconTrash, IconLock } from '@tabler/icons-react'
import { CustomModal } from '@/components/ui/custom-modal'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { useAppLocale } from '@/localization/use-app-locale'

interface LookupItem {
  id?: number
  clinic_id?: number
  name: string
  created_at?: string
  /** The exam layout this item comes from. */
  layout_id?: number | null
}

interface LookupTableManagerProps {
  tableName: string
  displayName: string
  /** One item's name for the add/edit titles; by default the display name without its last letter. */
  itemName?: string
  /** Why an item cannot be edited or deleted, for items the list must keep as they are. */
  lockedReason?: (item: LookupItem) => string | undefined
  items: LookupItem[]
  isLoading?: boolean
  onRefresh: () => void
  onCreate: (data: Omit<LookupItem, 'id'>) => Promise<LookupItem | null>
  onUpdate: (data: LookupItem) => Promise<LookupItem | null>
  onDelete: (id: number) => Promise<boolean>
}

export function LookupTableManager({
  tableName,
  displayName,
  itemName = displayName.slice(0, -1),
  lockedReason,
  items,
  isLoading = false,
  onRefresh,
  onCreate,
  onUpdate,
  onDelete
}: LookupTableManagerProps) {
  const { direction } = useAppLocale()
  const { t } = useTranslation()
  const [showModal, setShowModal] = useState(false)
  const [editingItem, setEditingItem] = useState<LookupItem | null>(null)
  const [formData, setFormData] = useState({ name: '' })
  const [loading, setLoading] = useState(false)

  const openCreateModal = () => {
    setEditingItem(null)
    setFormData({ name: '' })
    setShowModal(true)
  }

  const openEditModal = (item: LookupItem) => {
    setEditingItem(item)
    setFormData({ name: item.name })
    setShowModal(true)
  }

  const handleSave = async () => {
    if (loading) return

    if (!formData.name.trim()) {
      toast.error('השם הוא שדה חובה')
      return
    }

    try {
      setLoading(true)
      let result: LookupItem | null = null

      if (editingItem) {
        result = await onUpdate({ ...editingItem, name: formData.name.trim() })
      } else {
        result = await onCreate({ name: formData.name.trim() })
      }

      if (result) {
        toast.success(editingItem ? 'הפריט עודכן בהצלחה' : 'הפריט נוצר בהצלחה')
        setShowModal(false)
        onRefresh()
      } else {
        toast.error('שגיאה בשמירת הפריט')
      }
    } catch (error) {
      console.error('Error saving item:', error)
      toast.error('שגיאה בשמירת הפריט')
    } finally {
      setLoading(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (await askConfirm({ title: t('confirmDialog.deleteItem.title'), description: t('confirmDialog.deleteItem.description'), confirmText: t('confirmDialog.deleteItem.confirm') })) {
      try {
        const success = await onDelete(id)
        if (success) {
          toast.success('הפריט נמחק בהצלחה')
          onRefresh()
        } else {
          toast.error('שגיאה במחיקת הפריט')
        }
      } catch (error) {
        console.error('Error deleting item:', error)
        toast.error('שגיאה במחיקת הפריט')
      }
    }
  }

  return (
    <>
      <Card className="shadow-md border-none" dir={direction}>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="text-start">
              <CardTitle className="text-start">{displayName}</CardTitle>
              <div className="flex h-5 items-center gap-2">
                <p className="text-start text-sm text-muted-foreground">
                  {items.length} פריטים
                </p>
              </div>
            </div>
            <Button 
              onClick={openCreateModal}
              size="icon"
              className="bg-default text-default-foreground hover:bg-accent/90"
              title={`הוסף ${itemName} חדש`}
            >
              <IconPlus className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border-none min-h-[200px] relative" style={{scrollbarWidth: 'none'}}>
            {isLoading ? (
              <div className="absolute inset-0 border-none flex items-center justify-center bg-background/50 z-10">
                <div className="w-8 h-8 border-4 border-primary rounded-full animate-spin"></div>
              </div>
            ) : null}
            <Table elevated={false}>
              <TableBody>
                {!isLoading && items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={2} className="text-center py-8 text-muted-foreground">
                      אין פריטים
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((item) => (
                    <TableRow key={item.id} dir={direction}>
                      <TableCell className="text-start font-medium break-words whitespace-normal">
                        {item.name}
                      </TableCell>
                      <TableCell className="w-px">
                        {lockedReason?.(item) ? (
                          <span
                            className="flex h-8 w-[72px] items-center justify-center text-muted-foreground"
                            title={lockedReason(item)}
                            aria-label={lockedReason(item)}
                          >
                            <IconLock className="h-4 w-4" />
                          </span>
                        ) : (
                        <div className="flex gap-2">
                          <Button
                            variant="outline"
                            size="icon"
                            onClick={() => handleDelete(item.id!)}
                            className="text-red-600 hover:text-red-700 h-8 w-8"
                          >
                            <IconTrash className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="outline"
                            size="icon"
                            onClick={() => openEditModal(item)}
                            className="h-8 w-8"
                          >
                            <IconEdit className="h-4 w-4" />
                          </Button>
                        </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <CustomModal
        isOpen={showModal}
        onClose={() => !loading && setShowModal(false)}
        title={editingItem ? `ערוך ${itemName}` : `הוסף ${itemName} חדש`}
        className="max-w-md"
      >
        <div className="space-y-4" dir={direction}>
          <div className="space-y-2">
            <Label htmlFor="name" className="block text-start">
              שם *
            </Label>
            <Input
              id="name"
              value={formData.name}
              onChange={(e) => setFormData({ name: e.target.value })}
              placeholder="הזן שם"
              className="text-start"
              dir={direction}
            />
          </div>

          <div className="flex justify-start gap-2 pt-4">
            <Button 
              onClick={handleSave}
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  שומר...
                </>
              ) : (
                editingItem ? 'עדכן' : 'צור'
              )}
            </Button>
            <Button 
              variant="outline" 
              onClick={() => setShowModal(false)}
              disabled={loading}
            >
              ביטול
            </Button>
          </div>
        </div>
      </CustomModal>
    </>
  )
} 
