export const INVENTORY_CONDITIONS = [
  'ready',
  'needs_attention',
  'damaged',
] as const;

export type InventoryCondition = (typeof INVENTORY_CONDITIONS)[number];

export const INVENTORY_CONDITION_LABELS: Record<InventoryCondition, string> = {
  ready: 'Einsatzbereit',
  needs_attention: 'Pflege nötig',
  damaged: 'Defekt',
};
