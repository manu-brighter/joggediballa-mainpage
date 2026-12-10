import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  inventoryItems,
  inventoryLoanItems,
  inventoryLoans,
  inventoryLocations,
  inventoryStocks,
  users,
} from '../drizzle/schema';
import { getDb } from './db';
import {
  archiveInventoryItem,
  archiveInventoryLocation,
  checkoutInventory,
  getInventoryPhotoKey,
  listInventory,
  replaceInventoryPhoto,
  returnInventoryLoan,
  saveInventoryItem,
  saveInventoryLocation,
} from './inventory_db';

const testUrl = process.env.INVENTORY_TEST_DATABASE_URL;

describe.skipIf(!testUrl)('inventory with a real database', () => {
  const fixture = randomUUID();
  const locationIds: number[] = [];
  let borrowerId: number;
  const itemIds: number[] = [];

  beforeAll(async () => {
    if (!testUrl) throw new Error('Missing inventory test database.');
    const url = new URL(testUrl);
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.pathname !== '/inventory_verification'
    ) {
      throw new Error('Use a dedicated local inventory_verification database.');
    }
    process.env.DATABASE_URL = testUrl;
    const db = await getDb();
    if (!db) throw new Error('Missing inventory test connection.');
    const [result] = await db
      .insert(users)
      .values({ openId: fixture, name: 'Manu (Test)' });
    borrowerId = Number(result.insertId);
  });

  afterAll(async () => {
    if (!borrowerId) return;
    const db = await getDb();
    if (!db) throw new Error('Missing inventory test connection.');
    await db.transaction(async tx => {
      const loans = await tx
        .select({ id: inventoryLoans.id })
        .from(inventoryLoans)
        .where(eq(inventoryLoans.borrowerId, borrowerId));
      if (loans.length) {
        await tx.delete(inventoryLoanItems).where(
          inArray(
            inventoryLoanItems.loanId,
            loans.map(loan => loan.id),
          ),
        );
        await tx
          .delete(inventoryLoans)
          .where(eq(inventoryLoans.borrowerId, borrowerId));
      }
      if (itemIds.length) {
        await tx
          .delete(inventoryStocks)
          .where(inArray(inventoryStocks.itemId, itemIds));
        await tx
          .delete(inventoryItems)
          .where(inArray(inventoryItems.id, itemIds));
      }
      if (locationIds.length) {
        await tx
          .delete(inventoryLocations)
          .where(inArray(inventoryLocations.id, locationIds));
      }
      await tx.delete(users).where(eq(users.id, borrowerId));
    });
  });

  it('serializes checkouts, preserves reserved stock and returns a loan only once', async () => {
    const janis = await saveInventoryLocation({ name: `Janis ${fixture}` });
    locationIds.push(janis.id);
    const manu = await saveInventoryLocation({ name: `Manu ${fixture}` });
    locationIds.push(manu.id);
    const input = {
      name: 'Glühweinkocher',
      categoryIds: [],
      stock: [
        { locationId: janis.id, quantity: 1 },
        { locationId: manu.id, quantity: 1 },
      ],
    };
    const item = await saveInventoryItem(input);
    const itemId = item.id;
    itemIds.push(itemId);

    const checkout = {
      locationId: janis.id,
      borrowerId,
      borrowerName: 'Manu (Test)',
      items: [{ itemId, quantity: 1 }],
    };
    const attempts = [
      { ...checkout, requestId: randomUUID() },
      { ...checkout, requestId: randomUUID() },
    ];
    const racing = await Promise.allSettled(attempts.map(checkoutInventory));
    const winner = racing.findIndex(result => result.status === 'fulfilled');
    expect(racing.filter(result => result.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(racing.find(result => result.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT' },
    });

    const retry = await checkoutInventory(attempts[winner]);
    expect(retry).toMatchObject({ created: false });
    expect(racing[winner]).toMatchObject({ value: { id: retry.id } });
    await expect(
      checkoutInventory({
        ...attempts[winner],
        items: [{ itemId, quantity: 2 }],
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const inventory = await listInventory();
    expect(inventory.items.find(row => row.id === itemId)?.stock).toEqual(
      expect.arrayContaining([
        { locationId: janis.id, quantity: 1, available: 0 },
        { locationId: manu.id, quantity: 1, available: 1 },
      ]),
    );
    expect(inventory.loans.find(loan => loan.id === retry.id)).toMatchObject({
      borrowerId,
      borrowerName: 'Manu (Test)',
    });
    await expect(
      saveInventoryItem({
        ...input,
        id: itemId,
        revision: 1,
        stock: [{ locationId: manu.id, quantity: 2 }],
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(archiveInventoryLocation(janis.id)).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    const returns = await Promise.all([
      returnInventoryLoan(retry.id, borrowerId),
      returnInventoryLoan(retry.id, borrowerId),
    ]);
    expect(returns.filter(Boolean)).toHaveLength(1);
    const afterReturn = await listInventory();
    expect(afterReturn.items.find(row => row.id === itemId)?.stock).toEqual(
      expect.arrayContaining([
        { locationId: janis.id, quantity: 1, available: 1 },
        { locationId: manu.id, quantity: 1, available: 1 },
      ]),
    );
    expect(afterReturn.loans.some(loan => loan.id === retry.id)).toBe(false);
    await saveInventoryItem({
      ...input,
      id: itemId,
      revision: 1,
      stock: [{ locationId: manu.id, quantity: 2 }],
    });
    await expect(archiveInventoryItem(itemId, 1)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await archiveInventoryLocation(janis.id);
    await expect(checkoutInventory(attempts[winner])).resolves.toEqual({
      id: retry.id,
      created: false,
    });
  });

  it('only applies the first photo write for a revision', async () => {
    const location = await saveInventoryLocation({
      name: `Fototest ${fixture}`,
    });
    locationIds.push(location.id);
    const { id, revision } = await saveInventoryItem({
      name: 'Foto-Test',
      categoryIds: [],
      stock: [{ locationId: location.id, quantity: 1 }],
    });
    itemIds.push(id);

    const photos = ['first', 'second'].map(name => ({
      photoKey: `inventory/${name}.webp`,
      photoUrl: `/api/upload/inventory/${id}/photo`,
    }));
    const writes = await Promise.allSettled(
      photos.map(photo => replaceInventoryPhoto(id, revision, photo)),
    );
    const winner = writes.findIndex(write => write.status === 'fulfilled');
    expect(writes.filter(write => write.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(writes.find(write => write.status === 'rejected')).toMatchObject({
      reason: { code: 'CONFLICT' },
    });
    await expect(
      replaceInventoryPhoto(id, revision, null),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(getInventoryPhotoKey(id)).resolves.toBe(
      photos[winner].photoKey,
    );
    await expect(replaceInventoryPhoto(id, revision + 1, null)).resolves.toBe(
      photos[winner].photoKey,
    );
    await expect(getInventoryPhotoKey(id)).resolves.toBeNull();
  });
});
