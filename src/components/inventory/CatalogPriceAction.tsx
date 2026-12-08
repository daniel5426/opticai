import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { apiClient } from '@/lib/api-client';
import type { CatalogVariant } from '@/lib/inventory';
import { CatalogProductAction } from './CatalogProductAction';

export function CatalogPriceAction({ variant, price, currency = 'ILS', setVariants }: {
  variant: CatalogVariant;
  price?: number;
  currency?: string;
  setVariants: Dispatch<SetStateAction<CatalogVariant[]>>;
}) {
  const { t } = useTranslation();
  if (price == null || !Number.isFinite(price) || price < 0 || currency !== variant.currency ||
      (variant.default_retail != null && Math.abs(price - variant.default_retail) < 0.005)) return null;

  const updatePrice = async () => {
    const response = await apiClient.updateCatalogVariant(variant.id, { default_retail: price });
    if (response.error || !response.data) throw new Error('Catalog price update failed');
    const updated = { ...variant, ...response.data, balance: variant.balance };
    setVariants(previous => [...previous.filter(item => item.id !== updated.id), updated]);
    window.dispatchEvent(new Event('supply-applied'));
  };

  return <CatalogProductAction compact
    label={t('orderWorkspace.catalogUpdatePrice', { price: price.toFixed(2), currency })}
    onAction={updatePrice} />;
}
