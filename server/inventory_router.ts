import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { INVENTORY_CONDITIONS } from '../shared/inventory';
import type { TrpcContext } from './_core/context';
import { protectedProcedure, router } from './_core/trpc';
import { createActivityLog } from './db';
import {
  archiveInventoryCategory,
  archiveInventoryItem,
  archiveInventoryLocation,
  checkoutInventory,
  listInventory,
  replaceInventoryPhoto,
  returnInventoryLoan,
  saveInventoryCategory,
  saveInventoryItem,
  saveInventoryLocation,
} from './inventory_db';
import { hasPermission } from './permissions';
import { storageDeletePrivate } from './storage';

const manageInventory = protectedProcedure.use(async ({ ctx, next }) => {
  if (!(await hasPermission(ctx.user.role, 'manage_inventory'))) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Forbidden' });
  }
  return next({ ctx });
});

const id = z.number().int().positive().max(2_147_483_647);
const byId = z.object({ id });
const versionedItem = byId.extend({ revision: id });
const name = z.string().trim().min(1, 'Gib einen Namen ein.').max(120);
const notes = z.string().trim().max(2000).nullable().optional();
const quantity = z.number().int().min(1).max(999_999);
const namedEntry = z.object({ id: id.optional(), name });

const itemInput = namedEntry
  .extend({
    revision: id.optional(),
    notes,
    condition: z.enum(INVENTORY_CONDITIONS).nullable().optional(),
    categoryIds: z
      .array(id)
      .max(100)
      .refine(ids => new Set(ids).size === ids.length),
    stock: z
      .array(z.object({ locationId: id, quantity }))
      .min(1)
      .max(100)
      .refine(
        rows => new Set(rows.map(row => row.locationId)).size === rows.length,
        'Wähle jeden Lagerort nur einmal.',
      ),
  })
  .refine(
    input => !input.id || input.revision !== undefined,
    'Öffne den Gegenstand erneut.',
  );

const checkoutInput = z.object({
  locationId: id,
  requestId: z
    .string()
    .uuid()
    .transform(value => value.toLowerCase()),
  items: z
    .array(z.object({ itemId: id, quantity }))
    .min(1)
    .max(500)
    .refine(
      rows => new Set(rows.map(row => row.itemId)).size === rows.length,
      'Wähle jeden Gegenstand nur einmal.',
    ),
});

async function audit(
  user: NonNullable<TrpcContext['user']>,
  action: string,
  id: number,
) {
  await createActivityLog({
    userId: user.id,
    userName: user.displayName || user.name || 'Unbekannt',
    action: `inventory_${action}`,
    details: String(id),
  });
}

export const inventoryRouter = router({
  list: manageInventory.query(() => listInventory()),

  saveLocation: manageInventory
    .input(namedEntry.extend({ notes }))
    .mutation(async ({ input, ctx }) => {
      const location = await saveInventoryLocation(input);
      await audit(
        ctx.user,
        input.id ? 'update_location' : 'create_location',
        location.id,
      );
      return location;
    }),
  archiveLocation: manageInventory
    .input(byId)
    .mutation(async ({ input, ctx }) => {
      await archiveInventoryLocation(input.id);
      await audit(ctx.user, 'archive_location', input.id);
    }),
  saveCategory: manageInventory
    .input(namedEntry)
    .mutation(async ({ input, ctx }) => {
      const category = await saveInventoryCategory(input);
      await audit(
        ctx.user,
        input.id ? 'update_category' : 'create_category',
        category.id,
      );
      return category;
    }),
  archiveCategory: manageInventory
    .input(byId)
    .mutation(async ({ input, ctx }) => {
      await archiveInventoryCategory(input.id);
      await audit(ctx.user, 'archive_category', input.id);
    }),
  saveItem: manageInventory
    .input(itemInput)
    .mutation(async ({ input, ctx }) => {
      const item = await saveInventoryItem(input);
      await audit(ctx.user, input.id ? 'update_item' : 'create_item', item.id);
      return item;
    }),
  archiveItem: manageInventory
    .input(versionedItem)
    .mutation(async ({ input, ctx }) => {
      const oldKey = await archiveInventoryItem(input.id, input.revision);
      if (oldKey) await storageDeletePrivate(oldKey);
      await audit(ctx.user, 'archive_item', input.id);
    }),

  checkout: manageInventory
    .input(checkoutInput)
    .mutation(async ({ input, ctx }) => {
      const { id, created } = await checkoutInventory({
        ...input,
        borrowerId: ctx.user.id,
        borrowerName: (
          ctx.user.displayName ||
          ctx.user.name ||
          `Konto ${ctx.user.id}`
        ).slice(0, 255),
      });
      if (created) await audit(ctx.user, 'checkout', id);
      return { id };
    }),
  returnLoan: manageInventory.input(byId).mutation(async ({ input, ctx }) => {
    const changed = await returnInventoryLoan(input.id, ctx.user.id);
    if (changed) await audit(ctx.user, 'return', input.id);
  }),
  removePhoto: manageInventory
    .input(versionedItem)
    .mutation(async ({ input, ctx }) => {
      const oldKey = await replaceInventoryPhoto(
        input.id,
        input.revision,
        null,
      );
      if (oldKey) {
        await storageDeletePrivate(oldKey);
        await audit(ctx.user, 'remove_photo', input.id);
      }
    }),
});
