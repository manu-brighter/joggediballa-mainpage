import type { AppRouter } from '../../../../server/routers';
import type { inferRouterOutputs } from '@trpc/server';

export type Inventory = inferRouterOutputs<AppRouter>['inventory']['list'];
export type InventoryItem = Inventory['items'][number];
export type InventoryLocation = Inventory['locations'][number];
export type InventoryCategory = Inventory['categories'][number];
export type InventoryLoan = Inventory['loans'][number];

export const numberFormat = new Intl.NumberFormat('de-CH');
