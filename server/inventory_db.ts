import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, inArray, isNull, sum } from 'drizzle-orm';
import {
  inventoryCategories,
  inventoryItemCategories,
  inventoryItems,
  inventoryLoanItems,
  inventoryLoans,
  inventoryLocations,
  inventoryStocks,
} from '../drizzle/schema';
import type { InventoryCondition } from '../shared/inventory';
import { getDb } from './db';

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Das Inventar ist momentan nicht erreichbar.',
    });
  }
  return db;
}

type InventoryTransaction = Parameters<
  Parameters<Awaited<ReturnType<typeof requireDb>>['transaction']>[0]
>[0];

function notFound(message: string): never {
  throw new TRPCError({ code: 'NOT_FOUND', message });
}

function conflict(message: string): never {
  throw new TRPCError({ code: 'CONFLICT', message });
}

const itemNotFound = 'Dieser Gegenstand ist nicht mehr im Inventar.';
const locationNotFound = 'Dieser Lagerort ist nicht mehr verfügbar.';

function groupBy<T>(rows: T[], key: (row: T) => number) {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

function stockKey(itemId: number, locationId: number) {
  return `${itemId}:${locationId}`;
}

export async function listInventory() {
  const db = await requireDb();
  return db.transaction(
    async tx => {
      const locations = await tx
        .select({
          id: inventoryLocations.id,
          name: inventoryLocations.name,
          notes: inventoryLocations.notes,
        })
        .from(inventoryLocations)
        .where(eq(inventoryLocations.isActive, true))
        .orderBy(asc(inventoryLocations.name));
      const categories = await tx
        .select({
          id: inventoryCategories.id,
          name: inventoryCategories.name,
        })
        .from(inventoryCategories)
        .where(eq(inventoryCategories.isActive, true))
        .orderBy(asc(inventoryCategories.name));
      const items = await tx
        .select({
          id: inventoryItems.id,
          name: inventoryItems.name,
          notes: inventoryItems.notes,
          condition: inventoryItems.condition,
          photoUrl: inventoryItems.photoUrl,
          revision: inventoryItems.revision,
        })
        .from(inventoryItems)
        .where(eq(inventoryItems.isActive, true))
        .orderBy(asc(inventoryItems.name));
      const categoryLinks = await tx
        .select({
          itemId: inventoryItemCategories.itemId,
          categoryId: inventoryItemCategories.categoryId,
        })
        .from(inventoryItemCategories)
        .innerJoin(
          inventoryCategories,
          and(
            eq(inventoryCategories.id, inventoryItemCategories.categoryId),
            eq(inventoryCategories.isActive, true),
          ),
        );
      const stocks = await tx
        .select({
          itemId: inventoryStocks.itemId,
          locationId: inventoryStocks.locationId,
          quantity: inventoryStocks.quantity,
        })
        .from(inventoryStocks);
      const loans = await tx
        .select({
          id: inventoryLoans.id,
          borrowerId: inventoryLoans.borrowerId,
          borrowerName: inventoryLoans.borrowerName,
          locationId: inventoryLoans.locationId,
          createdAt: inventoryLoans.createdAt,
        })
        .from(inventoryLoans)
        .where(isNull(inventoryLoans.returnedAt))
        .orderBy(desc(inventoryLoans.id));
      const loanItems = await tx
        .select({
          loanId: inventoryLoanItems.loanId,
          itemId: inventoryLoanItems.itemId,
          name: inventoryItems.name,
          locationId: inventoryLoans.locationId,
          quantity: inventoryLoanItems.quantity,
        })
        .from(inventoryLoanItems)
        .innerJoin(
          inventoryLoans,
          and(
            eq(inventoryLoans.id, inventoryLoanItems.loanId),
            isNull(inventoryLoans.returnedAt),
          ),
        )
        .innerJoin(
          inventoryItems,
          eq(inventoryItems.id, inventoryLoanItems.itemId),
        )
        .orderBy(asc(inventoryItems.name));

      const categoriesByItem = groupBy(categoryLinks, row => row.itemId);
      const stockByItem = groupBy(stocks, row => row.itemId);
      const itemsByLoan = groupBy(loanItems, row => row.loanId);
      const reserved = new Map<string, number>();
      for (const { itemId, locationId, quantity } of loanItems) {
        const key = stockKey(itemId, locationId);
        reserved.set(key, (reserved.get(key) ?? 0) + quantity);
      }

      return {
        locations,
        categories,
        items: items.map(item => ({
          ...item,
          categoryIds: (categoriesByItem.get(item.id) ?? []).map(
            row => row.categoryId,
          ),
          stock: (stockByItem.get(item.id) ?? []).map(
            ({ locationId, quantity }) => ({
              locationId,
              quantity,
              available:
                quantity - (reserved.get(stockKey(item.id, locationId)) ?? 0),
            }),
          ),
        })),
        loans: loans.map(loan => ({
          ...loan,
          items: (itemsByLoan.get(loan.id) ?? []).map(
            ({ itemId, name, quantity }) => ({ itemId, name, quantity }),
          ),
        })),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export async function saveInventoryLocation(input: {
  id?: number;
  name: string;
  notes?: string | null;
}) {
  const db = await requireDb();
  const values = { name: input.name, notes: input.notes ?? null };
  if (!input.id) {
    const [result] = await db.insert(inventoryLocations).values(values);
    return { id: Number(result.insertId) };
  }

  const [result] = await db
    .update(inventoryLocations)
    .set(values)
    .where(
      and(
        eq(inventoryLocations.id, input.id),
        eq(inventoryLocations.isActive, true),
      ),
    );
  if (!result.affectedRows) notFound(locationNotFound);
  return { id: input.id };
}

export async function archiveInventoryLocation(id: number) {
  const db = await requireDb();
  await db.transaction(async tx => {
    await lockLocations(tx, [id]);
    const [stock] = await tx
      .select({ id: inventoryStocks.id })
      .from(inventoryStocks)
      .where(eq(inventoryStocks.locationId, id))
      .limit(1);
    if (stock) conflict('Lagere zuerst alle Gegenstände dieses Lagerorts um.');
    await tx
      .update(inventoryLocations)
      .set({ isActive: false })
      .where(eq(inventoryLocations.id, id));
  });
}

export async function saveInventoryCategory(input: {
  id?: number;
  name: string;
}) {
  const db = await requireDb();
  if (!input.id) {
    const [result] = await db
      .insert(inventoryCategories)
      .values({ name: input.name });
    return { id: Number(result.insertId) };
  }

  const [result] = await db
    .update(inventoryCategories)
    .set({ name: input.name })
    .where(
      and(
        eq(inventoryCategories.id, input.id),
        eq(inventoryCategories.isActive, true),
      ),
    );
  if (!result.affectedRows)
    notFound('Diese Kategorie ist nicht mehr verfügbar.');
  return { id: input.id };
}

export async function archiveInventoryCategory(id: number) {
  const db = await requireDb();
  const [result] = await db
    .update(inventoryCategories)
    .set({ isActive: false })
    .where(
      and(
        eq(inventoryCategories.id, id),
        eq(inventoryCategories.isActive, true),
      ),
    );
  if (!result.affectedRows)
    notFound('Diese Kategorie ist nicht mehr verfügbar.');
}

async function lockLocations(tx: InventoryTransaction, ids: number[]) {
  const locations = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(
      and(
        inArray(inventoryLocations.id, ids),
        eq(inventoryLocations.isActive, true),
      ),
    )
    .orderBy(asc(inventoryLocations.id))
    .for('update');
  if (locations.length !== ids.length) notFound(locationNotFound);
}

async function getActiveItem(tx: InventoryTransaction, id: number) {
  const [item] = await tx
    .select()
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, id), eq(inventoryItems.isActive, true)))
    .for('update');
  return item ?? notFound(itemNotFound);
}

function assertItemRevision(current: number, expected?: number) {
  if (current !== expected) {
    conflict('Der Gegenstand wurde inzwischen geändert. Öffne ihn erneut.');
  }
}

async function getReservedQuantities(
  tx: InventoryTransaction,
  itemIds: number[],
  locationId?: number,
) {
  const rows = await tx
    .select({
      itemId: inventoryLoanItems.itemId,
      locationId: inventoryLoans.locationId,
      quantity: sum(inventoryLoanItems.quantity),
    })
    .from(inventoryLoanItems)
    .innerJoin(inventoryLoans, eq(inventoryLoans.id, inventoryLoanItems.loanId))
    .where(
      and(
        isNull(inventoryLoans.returnedAt),
        inArray(inventoryLoanItems.itemId, itemIds),
        locationId === undefined
          ? undefined
          : eq(inventoryLoans.locationId, locationId),
      ),
    )
    .groupBy(inventoryLoanItems.itemId, inventoryLoans.locationId);
  return rows.map(row => ({ ...row, quantity: Number(row.quantity) }));
}

export async function saveInventoryItem(input: {
  id?: number;
  revision?: number;
  name: string;
  notes?: string | null;
  condition?: InventoryCondition | null;
  categoryIds: number[];
  stock: { locationId: number; quantity: number }[];
}) {
  const db = await requireDb();
  return db.transaction(
    async tx => {
      await lockLocations(
        tx,
        input.stock.map(stock => stock.locationId),
      );
      if (input.categoryIds.length) {
        const categories = await tx
          .select({ id: inventoryCategories.id })
          .from(inventoryCategories)
          .where(
            and(
              inArray(inventoryCategories.id, input.categoryIds),
              eq(inventoryCategories.isActive, true),
            ),
          )
          .orderBy(asc(inventoryCategories.id))
          .for('update');
        if (categories.length !== input.categoryIds.length)
          notFound('Eine Kategorie ist nicht mehr verfügbar.');
      }

      const values = {
        name: input.name,
        notes: input.notes ?? null,
        condition: input.condition ?? null,
      };
      let itemId = input.id;
      let revision = 1;
      if (itemId) {
        const item = await getActiveItem(tx, itemId);
        assertItemRevision(item.revision, input.revision);
        const reserved = await getReservedQuantities(tx, [itemId]);
        const stockByLocation = new Map(
          input.stock.map(stock => [stock.locationId, stock.quantity]),
        );
        if (
          reserved.some(
            row => row.quantity > (stockByLocation.get(row.locationId) ?? 0),
          )
        ) {
          conflict('Ausgeliehene Stücke müssen zuerst zurückgebracht werden.');
        }

        revision = item.revision + 1;
        await tx
          .update(inventoryItems)
          .set({ ...values, revision })
          .where(eq(inventoryItems.id, itemId));
        await tx
          .delete(inventoryItemCategories)
          .where(eq(inventoryItemCategories.itemId, itemId));
        await tx
          .delete(inventoryStocks)
          .where(eq(inventoryStocks.itemId, itemId));
      } else {
        const [result] = await tx
          .insert(inventoryItems)
          .values({ ...values, revision });
        itemId = Number(result.insertId);
      }

      const id = itemId;
      await tx
        .insert(inventoryStocks)
        .values(input.stock.map(stock => ({ ...stock, itemId: id })));
      if (input.categoryIds.length) {
        await tx
          .insert(inventoryItemCategories)
          .values(
            input.categoryIds.map(categoryId => ({ categoryId, itemId: id })),
          );
      }
      return { id, revision };
    },
    { isolationLevel: 'read committed' },
  );
}

export async function archiveInventoryItem(id: number, revision: number) {
  const db = await requireDb();
  return db.transaction(
    async tx => {
      const item = await getActiveItem(tx, id);
      assertItemRevision(item.revision, revision);
      const reserved = await getReservedQuantities(tx, [id]);
      if (reserved.length)
        conflict('Bring zuerst alle ausgeliehenen Stücke zurück.');
      await tx.delete(inventoryStocks).where(eq(inventoryStocks.itemId, id));
      await tx
        .delete(inventoryItemCategories)
        .where(eq(inventoryItemCategories.itemId, id));
      await tx
        .update(inventoryItems)
        .set({ isActive: false, photoUrl: null, photoKey: null })
        .where(eq(inventoryItems.id, id));
      return item.photoKey;
    },
    { isolationLevel: 'read committed' },
  );
}

export async function checkoutInventory(input: {
  locationId: number;
  requestId: string;
  borrowerId: number;
  borrowerName: string;
  items: { itemId: number; quantity: number }[];
}) {
  const db = await requireDb();
  return db.transaction(
    async tx => {
      // Changes to available stock serialize through the location and item rows.
      const [location] = await tx
        .select({ isActive: inventoryLocations.isActive })
        .from(inventoryLocations)
        .where(eq(inventoryLocations.id, input.locationId))
        .for('update');
      const [prior] = await tx
        .select()
        .from(inventoryLoans)
        .where(eq(inventoryLoans.requestId, input.requestId));
      if (prior) {
        if (
          prior.borrowerId !== input.borrowerId ||
          prior.locationId !== input.locationId
        ) {
          conflict('Diese Ausleihe wurde bereits erfasst.');
        }
        const priorItems = await tx
          .select({
            itemId: inventoryLoanItems.itemId,
            quantity: inventoryLoanItems.quantity,
          })
          .from(inventoryLoanItems)
          .where(eq(inventoryLoanItems.loanId, prior.id));
        const requested = new Map(
          input.items.map(item => [item.itemId, item.quantity]),
        );
        if (
          priorItems.length !== requested.size ||
          priorItems.some(item => requested.get(item.itemId) !== item.quantity)
        ) {
          conflict(
            'Diese Auswahl weicht von der bereits erfassten Ausleihe ab.',
          );
        }
        return { id: prior.id, created: false };
      }
      if (!location?.isActive) notFound(locationNotFound);

      const itemIds = input.items.map(item => item.itemId);
      const items = await tx
        .select({ id: inventoryItems.id, name: inventoryItems.name })
        .from(inventoryItems)
        .where(
          and(
            inArray(inventoryItems.id, itemIds),
            eq(inventoryItems.isActive, true),
          ),
        )
        .orderBy(asc(inventoryItems.id))
        .for('update');
      if (items.length !== itemIds.length) notFound(itemNotFound);

      const stocks = await tx
        .select()
        .from(inventoryStocks)
        .where(
          and(
            eq(inventoryStocks.locationId, input.locationId),
            inArray(inventoryStocks.itemId, itemIds),
          ),
        );
      const reserved = await getReservedQuantities(
        tx,
        itemIds,
        input.locationId,
      );
      const stockByItem = new Map(
        stocks.map(row => [row.itemId, row.quantity]),
      );
      const reservedByItem = new Map(
        reserved.map(row => [row.itemId, row.quantity]),
      );
      const requested = new Map(
        input.items.map(row => [row.itemId, row.quantity]),
      );
      for (const item of items) {
        const available =
          (stockByItem.get(item.id) ?? 0) - (reservedByItem.get(item.id) ?? 0);
        if ((requested.get(item.id) ?? 0) > available) {
          conflict(
            `«${item.name}» ist an diesem Ort nur noch ${available}-mal verfügbar.`,
          );
        }
      }

      const [result] = await tx.insert(inventoryLoans).values({
        requestId: input.requestId,
        locationId: input.locationId,
        borrowerId: input.borrowerId,
        borrowerName: input.borrowerName,
      });
      const id = Number(result.insertId);
      await tx
        .insert(inventoryLoanItems)
        .values(input.items.map(item => ({ ...item, loanId: id })));
      return { id, created: true };
    },
    { isolationLevel: 'read committed' },
  );
}

export async function returnInventoryLoan(id: number, returnedBy: number) {
  const db = await requireDb();
  const [result] = await db
    .update(inventoryLoans)
    .set({ returnedAt: new Date(), returnedBy })
    .where(and(eq(inventoryLoans.id, id), isNull(inventoryLoans.returnedAt)));
  if (result.affectedRows) return true;

  const [loan] = await db
    .select({ id: inventoryLoans.id })
    .from(inventoryLoans)
    .where(eq(inventoryLoans.id, id));
  if (!loan) notFound('Diese Ausleihe wurde nicht gefunden.');
  return false;
}

export async function replaceInventoryPhoto(
  id: number,
  revision: number,
  photo: { photoUrl: string; photoKey: string } | null,
) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const item = await getActiveItem(tx, id);
    assertItemRevision(item.revision, revision);
    if (!photo && !item.photoKey) return null;

    await tx
      .update(inventoryItems)
      .set({
        ...(photo ?? { photoUrl: null, photoKey: null }),
        revision: item.revision + 1,
      })
      .where(eq(inventoryItems.id, id));
    return item.photoKey;
  });
}

export async function getInventoryPhotoKey(id: number) {
  const db = await requireDb();
  const [item] = await db
    .select({ photoKey: inventoryItems.photoKey })
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, id), eq(inventoryItems.isActive, true)));
  return item?.photoKey ?? null;
}
