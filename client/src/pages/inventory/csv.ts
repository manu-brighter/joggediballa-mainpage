import { INVENTORY_CONDITION_LABELS } from '@shared/inventory';
import type { Inventory } from './types';

function csvCell(value: string | number) {
  if (typeof value === 'number') return String(value);

  // Prevent spreadsheet programs from evaluating user-entered text as a formula.
  const safe = /^[\s\uFEFF]*[=+@＝＋＠－-]|^[\t\r\n]/.test(value)
    ? `'${value}`
    : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function downloadInventoryCsv(inventory: Inventory) {
  const locations = new Map(
    inventory.locations.map(({ id, name }) => [id, name]),
  );
  const categories = new Map(
    inventory.categories.map(({ id, name }) => [id, name]),
  );
  const rows = [
    [
      'Gegenstand',
      'Lagerort',
      'Bestand',
      'Verfügbar',
      'Ausgeliehen',
      'Kategorien',
      'Zustand',
      'Notizen',
    ],
    ...inventory.items.flatMap(item => {
      const categoryNames = item.categoryIds
        .map(id => categories.get(id))
        .filter(Boolean)
        .join(', ');
      return item.stock.map(({ locationId, quantity, available }) => [
        item.name,
        locations.get(locationId) ?? '',
        quantity,
        available,
        quantity - available,
        categoryNames,
        item.condition ? INVENTORY_CONDITION_LABELS[item.condition] : '',
        item.notes ?? '',
      ]);
    }),
  ];

  const csv = rows.map(row => row.map(csvCell).join(';')).join('\r\n');
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'vereinsinventar.csv';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
