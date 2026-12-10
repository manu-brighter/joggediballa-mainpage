import { once } from 'node:events';
import { request, type Server } from 'node:http';
import { TRPCError } from '@trpc/server';
import express from 'express';
import { SignJWT } from 'jose';
import sharp from 'sharp';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { User } from '../drizzle/schema';
import { COOKIE_NAME } from '../shared/const';
import { getJwtSecretBytes } from './_core/env';
import { getAllPermissions, getUserByOpenId } from './db';
import { getInventoryPhotoKey, replaceInventoryPhoto } from './inventory_db';
import { clearPermissionCache } from './permissions';
import {
  storageDeletePrivate,
  storagePutPrivate,
  storageReadPrivate,
} from './storage';
import { uploadRouter } from './uploadRoutes';

vi.mock('./db', async importOriginal => ({
  ...(await importOriginal<typeof import('./db')>()),
  getAllPermissions: vi.fn(),
  getUserByOpenId: vi.fn(),
  createActivityLog: vi.fn(),
}));
vi.mock('./inventory_db', () => ({
  getInventoryPhotoKey: vi.fn(),
  replaceInventoryPhoto: vi.fn(),
}));
vi.mock('./storage', async importOriginal => ({
  ...(await importOriginal<typeof import('./storage')>()),
  storageDeletePrivate: vi.fn(),
  storagePutPrivate: vi.fn(),
  storageReadPrivate: vi.fn(),
}));

const existingKey = 'inventory/previous.webp';

describe('inventory photo routes', () => {
  let server: Server;
  let photoUrl: string;
  let cookie: string;
  let image: Uint8Array<ArrayBuffer>;

  beforeAll(async () => {
    const app = express().use('/api/upload', uploadRouter);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Expected a TCP test listener.');
    photoUrl = `http://127.0.0.1:${address.port}/api/upload/inventory/1/photo`;
    const token = await new SignJWT({ openId: 'inventory-photo-test' })
      .setProtectedHeader({ alg: 'HS256' })
      .sign(getJwtSecretBytes());
    cookie = `${COOKIE_NAME}=${token}`;
    image = new Uint8Array(
      await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#008e96' },
      })
        .png()
        .toBuffer(),
    );
  });

  afterAll(async () => {
    if (server)
      await new Promise<void>((resolve, reject) => {
        server.close(error => (error ? reject(error) : resolve()));
      });
  });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getUserByOpenId).mockResolvedValue({
      id: 1,
      role: 'editor',
    } as User);
    vi.mocked(getAllPermissions).mockResolvedValue([]);
    vi.mocked(getInventoryPhotoKey).mockResolvedValue(existingKey);
    vi.mocked(storageReadPrivate).mockResolvedValue(Buffer.from('photo'));
    vi.mocked(replaceInventoryPhoto).mockResolvedValue(existingKey);
    clearPermissionCache();
  });

  function grantInventory() {
    vi.mocked(getAllPermissions).mockResolvedValue([
      { id: 1, permissionKey: 'manage_inventory', role: 'editor' },
    ]);
    clearPermissionCache();
  }

  function photoRequest(
    method: 'GET' | 'POST',
    signedIn: boolean,
    revision = '?revision=2',
  ) {
    const body = method === 'POST' ? new FormData() : undefined;
    body?.append(
      'file',
      new Blob([image], { type: 'image/png' }),
      'inventory.png',
    );
    return fetch(photoUrl + (method === 'POST' ? revision : ''), {
      method,
      headers: signedIn ? { cookie } : undefined,
      body,
    });
  }

  it.each(['GET', 'POST'] as const)(
    'requires authentication and the inventory role on %s',
    async method => {
      expect((await photoRequest(method, false)).status).toBe(401);
      expect((await photoRequest(method, true)).status).toBe(403);
      expect(getInventoryPhotoKey).not.toHaveBeenCalled();
      expect(storagePutPrivate).not.toHaveBeenCalled();

      grantInventory();
      const response = await photoRequest(method, true);
      expect(response.status).toBe(200);
      if (method === 'GET') {
        expect(response.headers.get('cache-control')).toBe('private, no-store');
      }
    },
  );

  it('requires a valid revision before accepting an upload', async () => {
    grantInventory();
    expect((await photoRequest('POST', true, '')).status).toBe(400);
    expect((await photoRequest('POST', true, '?revision=-1')).status).toBe(400);
    expect(storagePutPrivate).not.toHaveBeenCalled();
  });

  it('returns a conflict and cleans up only the rejected upload', async () => {
    grantInventory();
    vi.mocked(replaceInventoryPhoto).mockRejectedValueOnce(
      new TRPCError({
        code: 'CONFLICT',
        message: 'Der Gegenstand wurde inzwischen geändert.',
      }),
    );
    const response = await photoRequest('POST', true);
    expect(response.status).toBe(409);
    expect(replaceInventoryPhoto).toHaveBeenCalledWith(
      1,
      2,
      expect.objectContaining({
        photoUrl: '/api/upload/inventory/1/photo',
      }),
    );
    const [attemptedKey] = vi.mocked(storagePutPrivate).mock.calls[0];
    expect(storageDeletePrivate).toHaveBeenCalledExactlyOnceWith(attemptedKey);
    expect(storageDeletePrivate).not.toHaveBeenCalledWith(existingKey);
  });

  it('does not reserve slots for clients that disconnect during authorization', async () => {
    grantInventory();
    const editor = { id: 1, role: 'editor' } as User;
    for (let attempt = 0; attempt < 2; attempt++) {
      const lookedUp = Promise.withResolvers<void>();
      const finishLookup = Promise.withResolvers<User>();
      const disconnected = Promise.withResolvers<void>();
      vi.mocked(getUserByOpenId).mockImplementationOnce(async () => {
        lookedUp.resolve();
        return finishLookup.promise;
      });
      server.prependOnceListener('request', (_req, res) => {
        res.once('close', disconnected.resolve);
      });
      const client = request(photoUrl + '?revision=2', {
        method: 'POST',
        headers: {
          cookie,
          'Content-Type': 'multipart/form-data; boundary=inventory-test',
          'Content-Length': '100000',
        },
      });
      client.on('error', () => undefined);
      client.write('--inventory-test\r\n');
      try {
        await lookedUp.promise;
        client.destroy();
        await disconnected.promise;
      } finally {
        client.destroy();
        finishLookup.resolve(editor);
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    }

    expect((await photoRequest('POST', true)).status).toBe(200);
  });

  it('limits concurrent uploads and frees their slots after completion', async () => {
    grantInventory();
    const gate = Promise.withResolvers<void>();
    vi.mocked(replaceInventoryPhoto).mockImplementation(async () => {
      if (vi.mocked(replaceInventoryPhoto).mock.calls.length <= 2)
        await gate.promise;
      return existingKey;
    });
    const active = [photoRequest('POST', true), photoRequest('POST', true)];
    try {
      await vi.waitFor(() =>
        expect(replaceInventoryPhoto).toHaveBeenCalledTimes(2),
      );
      expect((await photoRequest('POST', true)).status).toBe(429);
      expect(storagePutPrivate).toHaveBeenCalledTimes(2);
    } finally {
      gate.resolve();
      await Promise.all(active);
    }

    expect((await photoRequest('POST', true)).status).toBe(200);
  });
});
