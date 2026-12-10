/**
 * Upload routes — fully rewritten (Phase 3b, A-P0-03).
 *
 * Previously this file rolled its own multipart parser and accepted unauthenticated
 * uploads with no size cap, no MIME sniff, no decompression-bomb defence, and
 * no path-traversal handling. The new implementation:
 *
 *   - Uses `multer` (memory storage) with strict size + file-count caps.
 *   - Requires a logged-in user with role >= editor on every route.
 *   - Validates uploads with `sharp.metadata()` — sharp throws on non-image
 *     bytes, so this doubles as a magic-byte sniff. We only accept
 *     image/jpeg, image/png, image/webp.
 *   - Pixel cap (`limitInputPixels`) prevents PNG decompression-bomb DoS.
 *   - Generates filenames server-side via `nanoid()` + sniffed extension —
 *     the client name is never written to disk.
 *
 * The four upload routes share one handler factory.
 */

import { Router, Request, Response, NextFunction } from 'express';
import { TRPCError } from '@trpc/server';
import multer from 'multer';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import rateLimit from 'express-rate-limit';
import { parse as parseCookieHeader } from 'cookie';
import { jwtVerify } from 'jose';
import { COOKIE_NAME } from '../shared/const';
import { ENV, getJwtSecretBytes } from './_core/env';
import { hasPermission } from './permissions';
import { getInventoryPhotoKey, replaceInventoryPhoto } from './inventory_db';
import {
  storageDeletePrivate,
  storagePut,
  storagePutPrivate,
  storageReadPrivate,
} from './storage';
import {
  createActivityLog,
  getUserByOpenId,
  getSlideshowSettings,
  getSlideshowStats,
  createSlideshowPhoto,
  bumpPhotoVersion,
} from './db';

// ---------------------------------------------------------------------------
// Auth middleware — JWT cookie verification at the Express layer.
// Mirrors server/_core/sdk.ts but adapted for Express (the tRPC context helper
// expects the tRPC pipeline). Kept tiny on purpose.
// ---------------------------------------------------------------------------

type AuthedUser = {
  id: number;
  role: 'admin' | 'maintainer' | 'editor' | 'user' | 'visitor';
};

type AuthedRequest = Request & { authUser?: AuthedUser };

const EDITOR_ROLES = new Set(['admin', 'maintainer', 'editor']);

async function requireAuthExpress(
  req: Request,
  res: Response,
  next: NextFunction,
  allowed: (role: AuthedUser['role']) => boolean | Promise<boolean> = role =>
    EDITOR_ROLES.has(role),
): Promise<void> {
  try {
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const cookies = parseCookieHeader(cookieHeader);
    const token = cookies[COOKIE_NAME];
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      algorithms: ['HS256'],
    });
    const openId = (payload as Record<string, unknown>).openId;
    if (typeof openId !== 'string' || openId.length === 0) {
      res.status(401).json({ error: 'Invalid session' });
      return;
    }

    const user = await getUserByOpenId(openId);
    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }
    if (!(await allowed(user.role))) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    (req as AuthedRequest).authUser = { id: user.id, role: user.role };
    next();
  } catch (err) {
    console.warn('[Upload] Auth failed:', String(err));
    res.status(401).json({ error: 'Authentication failed' });
  }
}

function requireInventoryAccess(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  return requireAuthExpress(req, res, next, role =>
    hasPermission(role, 'manage_inventory'),
  );
}

// ---------------------------------------------------------------------------
// Multer config — memory storage, hard size & file-count caps.
// ---------------------------------------------------------------------------

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: ENV.uploadMaxBytes,
    files: 1,
    fields: 4,
  },
});

// ---------------------------------------------------------------------------
// Validation — sharp.metadata() doubles as magic-byte sniff. We never trust
// the client-provided MIME or filename.
// ---------------------------------------------------------------------------

type SniffedImage = {
  buffer: Buffer;
  ext: 'jpg' | 'png' | 'webp';
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
};

// Decompression-bomb ceiling — doubles as sharp's `limitInputPixels` (blocks a
// crafted image from blowing up memory during decode) and as an explicit
// pixel-count reject in sniffImage. A crafted PNG has no shrink-on-load, so
// N megapixels ≈ 4·N MB of RAM on decode.
//
// Editor-gated routes get a generous ceiling (120 MP covers 61 MP cameras with
// headroom; legit-but-large photos pass here and are downscaled below). The
// UNAUTHENTICATED slideshow route keeps the original tight ceiling so anonymous
// callers can't drive up decode memory.
const MAX_PIXELS_AUTHED = 120_000_000;
const MAX_PIXELS_PUBLIC = 25_000_000;

async function sniffImage(
  buf: Buffer,
  maxPixels: number = MAX_PIXELS_AUTHED,
): Promise<SniffedImage | null> {
  try {
    const meta = await sharp(buf, { limitInputPixels: maxPixels }).metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (!w || !h) return null;
    if (w * h > maxPixels) return null;

    switch (meta.format) {
      // sharp reports JPEG as 'jpeg' — there is no 'jpg' variant to match on.
      case 'jpeg':
        return {
          buffer: buf,
          ext: 'jpg',
          mime: 'image/jpeg',
          width: w,
          height: h,
        };
      case 'png':
        return {
          buffer: buf,
          ext: 'png',
          mime: 'image/png',
          width: w,
          height: h,
        };
      case 'webp':
        return {
          buffer: buf,
          ext: 'webp',
          mime: 'image/webp',
          width: w,
          height: h,
        };
      default:
        return null; // rejects svg, gif, avif, heic, tiff, …
    }
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Handler factory — every route reduces to:
//   router.post(path, requireAuthExpress, upload.single('file'), make(...))
// ---------------------------------------------------------------------------

type Variant = {
  prefix: string; // storage key prefix, e.g. 'events/compressed'
  resize?: { w: number; h: number; quality: number }; // omitted = original
  forceJpeg?: boolean; // resize variants are always JPEG
};

type RouteSpec = {
  /** What the response field names look like; first variant is `url`/`key`. */
  variants: { name: string; spec: Variant }[];
};

function makeUploadHandler(spec: RouteSpec) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      if (!req.file) {
        res
          .status(400)
          .json({ error: 'No file provided (field name: "file")' });
        return;
      }

      const sniffed = await sniffImage(req.file.buffer);
      if (!sniffed) {
        res
          .status(415)
          .json({ error: 'Unsupported or invalid image (JPEG/PNG/WebP only)' });
        return;
      }

      const photoId = nanoid();
      const results: Record<string, string> = {};

      for (const v of spec.variants) {
        let buffer: Buffer = sniffed.buffer;
        let mime: string = sniffed.mime;
        let ext: string = sniffed.ext;

        if (v.spec.resize) {
          buffer = await sharp(sniffed.buffer, {
            limitInputPixels: MAX_PIXELS_AUTHED,
          })
            // .rotate() with no args = bake in EXIF orientation, then sharp
            // drops metadata (incl. GPS) on encode. Without it, portrait
            // phone/camera shots would be stored sideways.
            .rotate()
            .resize(v.spec.resize.w, v.spec.resize.h, {
              fit: 'inside',
              withoutEnlargement: true,
            })
            .jpeg({ quality: v.spec.resize.quality, mozjpeg: true })
            .toBuffer();
          mime = 'image/jpeg';
          ext = 'jpg';
        }

        const key = `${v.spec.prefix}/${photoId}.${ext}`;
        const { url, key: storageKey } = await storagePut(key, buffer, mime);

        if (v.name === 'original') {
          results.url = url;
          results.key = storageKey;
        } else {
          results[`${v.name}Url`] = url;
          results[`${v.name}Key`] = storageKey;
        }
      }

      res.json(results);
    } catch (error) {
      console.error('[Upload] Handler failed:', error);
      res.status(500).json({ error: 'Upload failed' });
    }
  };
}

// ---------------------------------------------------------------------------
// Multer error → JSON.
// ---------------------------------------------------------------------------

function multerErrorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res
        .status(413)
        .json({ error: `File exceeds ${ENV.uploadMaxBytes} byte limit` });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }
  next(err);
}

// ---------------------------------------------------------------------------
// Routes — all auth-gated, all using the shared handler factory.
// ---------------------------------------------------------------------------

const router = Router();

router.post(
  '/profile-picture',
  requireAuthExpress,
  upload.single('file'),
  makeUploadHandler({
    variants: [{ name: 'original', spec: { prefix: 'profile-pictures' } }],
  }),
);

router.post(
  '/sponsor-logo',
  requireAuthExpress,
  upload.single('file'),
  makeUploadHandler({
    variants: [{ name: 'original', spec: { prefix: 'sponsors' } }],
  }),
);

router.post(
  '/event-photo',
  requireAuthExpress,
  upload.single('file'),
  makeUploadHandler({
    variants: [
      {
        // "original" is the HD image the lightbox loads on demand. We cap it at
        // 4096 px longest edge (> 4K) at high quality instead of storing the
        // raw camera file — keeps it razor-sharp while turning a 31 MP / 20 MB
        // upload into ~11 MP / ~4 MB. Bump this constant if you want more res.
        name: 'original',
        spec: {
          prefix: 'events/original',
          resize: { w: 4096, h: 4096, quality: 90 },
        },
      },
      {
        name: 'compressed',
        spec: {
          prefix: 'events/compressed',
          resize: { w: 1200, h: 1200, quality: 65 },
        },
      },
      {
        name: 'thumbnail',
        spec: {
          prefix: 'events/thumbnails',
          resize: { w: 400, h: 400, quality: 60 },
        },
      },
    ],
  }),
);

router.post(
  '/team-member-photo',
  requireAuthExpress,
  upload.single('file'),
  makeUploadHandler({
    variants: [
      { name: 'original', spec: { prefix: 'team-members/original' } },
      {
        name: 'compressed',
        spec: {
          prefix: 'team-members/compressed',
          resize: { w: 512, h: 512, quality: 70 },
        },
      },
    ],
  }),
);

// ---------------------------------------------------------------------------
// Public guest upload for the live slideshow. NO auth — gated by token +
// rate limit. Same-origin POST passes csrfGuard (Origin === appOrigin / same
// host in dev). All-in-one: validate -> sharp -> store -> DB insert. Low orphan
// risk — stored files may be left if the DB insert fails (acceptable here).
// Limit is DB-configurable (slideshowSettings.uploadRateLimit).
// ---------------------------------------------------------------------------

const slideshowUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: async () => {
    try {
      const s = await getSlideshowSettings();
      return s.uploadRateLimit;
    } catch {
      return 80;
    }
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zu viele Uploads. Bitte einen Moment warten.' },
});

router.post(
  '/slideshow-photo',
  slideshowUploadLimiter,
  upload.single('file'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const token =
        (typeof req.query.token === 'string' ? req.query.token : '') ||
        (typeof req.body?.token === 'string' ? req.body.token : '');
      const settings = await getSlideshowSettings();
      if (!token || token !== settings.uploadToken) {
        res.status(403).json({ error: 'Ungültiger Link' });
        return;
      }
      if (!settings.uploadsOpen) {
        res.status(423).json({ error: 'Uploads sind aktuell geschlossen' });
        return;
      }
      const stats = await getSlideshowStats();
      if (stats.pending + stats.approved >= settings.maxPhotos) {
        res.status(409).json({ error: 'Das Album ist voll' });
        return;
      }
      if (!req.file) {
        res
          .status(400)
          .json({ error: 'No file provided (field name: "file")' });
        return;
      }
      // Unauthenticated route: tight pixel ceiling (see MAX_PIXELS_PUBLIC).
      const sniffed = await sniffImage(req.file.buffer, MAX_PIXELS_PUBLIC);
      if (!sniffed) {
        res.status(415).json({ error: 'Ungültiges Bild (nur JPEG/PNG/WebP)' });
        return;
      }

      const id = nanoid();
      // .rotate() ohne Args = EXIF-Auto-Orientierung, dann EXIF/GPS gestrippt.
      // resolveWithObject liefert die finalen Dimensionen aus der Encode-
      // Pipeline — kein zweiter Decode des Display-Buffers nötig.
      const { data: displayBuf, info: displayInfo } = await sharp(
        sniffed.buffer,
        {
          limitInputPixels: MAX_PIXELS_PUBLIC,
        },
      )
        .rotate()
        .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 72, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      const thumbBuf = await sharp(sniffed.buffer, {
        limitInputPixels: MAX_PIXELS_PUBLIC,
      })
        .rotate()
        .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 55 })
        .toBuffer();

      const display = await storagePut(
        `slideshow/display/${id}.jpg`,
        displayBuf,
        'image/jpeg',
      );
      const thumb = await storagePut(
        `slideshow/thumb/${id}.jpg`,
        thumbBuf,
        'image/jpeg',
      );

      const status: 'pending' | 'approved' = settings.moderationEnabled
        ? 'pending'
        : 'approved';
      const photoId = await createSlideshowPhoto({
        status,
        displayUrl: display.url,
        displayKey: display.key,
        thumbnailUrl: thumb.url,
        thumbnailKey: thumb.key,
        width: displayInfo.width,
        height: displayInfo.height,
        bytes: displayBuf.length,
        uploaderIp: req.ip ?? null,
      });
      if (status === 'approved') await bumpPhotoVersion();

      res.json({
        status: status === 'approved' ? 'live' : 'pending',
        id: photoId,
      });
    } catch (error) {
      console.error('[Upload] slideshow-photo failed:', error);
      res.status(500).json({ error: 'Upload fehlgeschlagen' });
    }
  },
);

router.use(multerErrorMiddleware);

const inventoryPhotoRoute = '/inventory/:itemId/photo';
const inventoryPhotoMaxBytes = 192 * 1024;
const inventoryPhotoMaxPixels = 52_000_000;
const maxConcurrentInventoryUploads = 2;
let activeInventoryUploads = 0;

const parseInventoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1, fields: 0 },
}).single('file');

function parseInventoryInteger(value: unknown) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return id <= 2_147_483_647 ? id : null;
}

router.get(inventoryPhotoRoute, requireInventoryAccess, async (req, res) => {
  const id = parseInventoryInteger(req.params.itemId);
  res.set('Cache-Control', 'private, no-store');
  if (id === null) return res.sendStatus(404);

  const key = await getInventoryPhotoKey(id);
  const image = key && (await storageReadPrivate(key));
  if (!image) return res.sendStatus(404);

  return res.type('image/webp').send(image);
});

async function storeInventoryPhoto(
  req: Request,
  res: Response,
  id: number,
  revision: number,
  userId: number,
) {
  try {
    await new Promise<void>((resolve, reject) => {
      parseInventoryUpload(req, res, error =>
        error ? reject(error) : resolve(),
      );
    });
  } catch (error) {
    const tooLarge =
      error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      error: tooLarge
        ? 'Das Foto darf höchstens 12 MB gross sein.'
        : 'Wähle eine einzelne Bilddatei aus.',
    });
  }

  const image =
    req.file && (await sniffImage(req.file.buffer, inventoryPhotoMaxPixels));
  if (!image)
    return res
      .status(400)
      .json({ error: 'Wähle ein gültiges JPEG-, PNG- oder WebP-Foto.' });

  let compressed: Buffer;
  try {
    const source = sharp(image.buffer, {
      limitInputPixels: inventoryPhotoMaxPixels,
    }).rotate();
    compressed = await source
      .clone()
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
    if (compressed.length > inventoryPhotoMaxBytes) {
      compressed = await source
        .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 55 })
        .toBuffer();
    }
  } catch {
    return res
      .status(400)
      .json({ error: 'Das Foto konnte nicht gelesen werden.' });
  }
  if (compressed.length > inventoryPhotoMaxBytes) {
    return res.status(400).json({
      error: 'Das Foto konnte nicht ausreichend verkleinert werden.',
    });
  }

  const photoKey = `inventory/${nanoid()}.webp`;
  const photoUrl = `/api/upload/inventory/${id}/photo`;
  try {
    await storagePutPrivate(photoKey, compressed);
    const previous = await replaceInventoryPhoto(id, revision, {
      photoKey,
      photoUrl,
    });
    if (previous) await storageDeletePrivate(previous);
  } catch (error) {
    await storageDeletePrivate(photoKey);
    if (error instanceof TRPCError && error.code === 'NOT_FOUND') {
      return res.status(404).json({ error: error.message });
    }
    if (error instanceof TRPCError && error.code === 'CONFLICT') {
      return res.status(409).json({ error: error.message });
    }
    console.error('[Upload] Inventory photo failed:', error);
    return res
      .status(500)
      .json({ error: 'Das Foto konnte nicht gespeichert werden.' });
  }

  await createActivityLog({
    userId,
    action: 'inventory_save_photo',
    details: String(id),
  });
  return res.json({ photoUrl });
}

router.post(inventoryPhotoRoute, requireInventoryAccess, async (req, res) => {
  if (req.destroyed || res.destroyed) return;
  const id = parseInventoryInteger(req.params.itemId);
  const user = (req as AuthedRequest).authUser;
  if (id === null || !user)
    return res.status(404).json({ error: 'Gegenstand nicht gefunden.' });

  const revision = parseInventoryInteger(req.query.revision);
  if (revision === null) {
    return res.status(400).json({ error: 'Öffne den Gegenstand erneut.' });
  }

  if (activeInventoryUploads >= maxConcurrentInventoryUploads) {
    return res.set('Retry-After', '2').status(429).json({
      error: 'Gerade werden mehrere Fotos gespeichert. Versuche es erneut.',
    });
  }

  // Hold the slot during multipart parsing, image processing and storage.
  activeInventoryUploads++;
  try {
    return await storeInventoryPhoto(req, res, id, revision, user.id);
  } finally {
    activeInventoryUploads--;
  }
});

export { router as uploadRouter };
