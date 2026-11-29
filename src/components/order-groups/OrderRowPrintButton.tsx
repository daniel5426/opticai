import React, { useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { type GroupEntry } from '@/lib/order-groups';
import { printOrderGroup } from '@/lib/order-docx/print-order-group';

/** Prints a list row's saved orders, the same document as printing from inside the order. */
export function OrderRowPrintButton({ entries, label }: { entries: GroupEntry[]; label: string }) {
  const { t } = useTranslation();
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    setPrinting(true);
    try {
      await printOrderGroup(entries);
    } catch (error) {
      console.error('Error printing orders:', error);
      toast.error(t('orderGroupPrintError'));
    } finally {
      setPrinting(false);
    }
  };
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} title={label} disabled={printing || !entries.length}
      onClick={(event) => { event.stopPropagation(); void print(); }}>
      {printing ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
    </Button>
  );
}
