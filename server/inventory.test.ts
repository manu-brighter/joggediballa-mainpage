import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrpcContext } from './_core/context';

vi.mock('./db', async () => {
  const actual = await vi.importActual<typeof import('./db')>('./db');
  return {
    ...actual,
    getDb: async () => null,
    getAllPermissions: vi.fn(),
  };
});

import { getAllPermissions } from './db';
import { clearPermissionCache } from './permissions';
import { appRouter } from './routers';

function caller(role: 'admin' | 'maintainer' | 'editor' | 'user' | null) {
  return appRouter.createCaller({
    user: role ? ({ id: 1, role, name: 'Manu' } as TrpcContext['user']) : null,
    req: { headers: {} } as TrpcContext['req'],
    res: {} as TrpcContext['res'],
  }).inventory;
}

const requestId = '62ce0bfd-a3cd-4a25-852b-62c3dda3e558';
const checkout = {
  locationId: 1,
  requestId,
  items: [{ itemId: 1, quantity: 1 }],
};

describe('inventory', () => {
  beforeEach(() => {
    vi.mocked(getAllPermissions).mockResolvedValue([
      { id: 1, permissionKey: 'manage_inventory', role: 'admin' },
      { id: 2, permissionKey: 'manage_inventory', role: 'maintainer' },
    ]);
    clearPermissionCache();
  });

  it('keeps stock, loans and photos behind the inventory permission', async () => {
    await expect(caller(null).list()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(caller('user').list()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(caller('editor').checkout(checkout)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(caller('user').returnLoan({ id: 1 })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      caller('user').removePhoto({ id: 1, revision: 1 }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('honours permission changes in the dashboard for existing roles', async () => {
    const input = { ...checkout, items: [] };
    await expect(caller('editor').checkout(input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    vi.mocked(getAllPermissions).mockResolvedValue([
      { id: 3, permissionKey: 'manage_inventory', role: 'editor' },
    ]);
    clearPermissionCache();
    await expect(caller('editor').checkout(input)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(caller('admin').checkout(input)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it.each([0, -1, 0.5])(
    'rejects invalid quantity %s for checkout and stock',
    async quantity => {
      await expect(
        caller('maintainer').checkout({
          ...checkout,
          items: [{ itemId: 1, quantity }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller('admin').saveItem({
          name: 'Glühweinkocher',
          categoryIds: [],
          stock: [{ locationId: 1, quantity }],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    },
  );

  it('rejects duplicate rows within one checkout or inventory update', async () => {
    await expect(
      caller('admin').checkout({
        ...checkout,
        items: [...checkout.items, ...checkout.items],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(
      caller('admin').saveItem({
        name: 'Glühweinkocher',
        categoryIds: [],
        stock: [
          { locationId: 1, quantity: 1 },
          { locationId: 1, quantity: 2 },
        ],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
