import fs from 'node:fs';
import path from 'node:path';

import {
  addPhoto,
  errorCode,
  forgetLinksForTests,
  loadCourtGallery,
  loadFriendPhotos,
  loadMyPhotos,
  loadPhotoOptions,
  PhotoError,
  reportPhoto,
  type Upload,
} from '@/lib/photos/api';
import { cleanJpeg } from '@/lib/photos/clean-jpeg';
import * as copy from '@/lib/photos/copy';
import { discard, MAX_BYTES, pickPhoto, preparePhoto } from '@/lib/photos/prepare';
import type { MyPhoto } from '@/lib/photos/types';

// Photos, client side (docs/specs/photos.md): what leaves the phone, the calls in order, a retry
// that carries on, and links that last an hour.

const mockDb = {
  calls: [] as unknown[][],
  rpc: {} as Record<string, { data?: unknown; error?: { message: string } }>,
  upload: [] as ({ message: string } | null)[],
  process: [] as { data?: unknown; error?: unknown }[],
};
jest.mock('@/lib/supabase', () => {
  const client = {
    rpc: async (name: string, args: unknown) => {
      mockDb.calls.push(['rpc', name, args]);
      const r = mockDb.rpc[name] ?? {};
      return { data: r.data ?? null, error: r.error ?? null };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (p: string, body: ArrayBuffer, opts: unknown) => {
          mockDb.calls.push(['upload', bucket, p, body, opts]);
          return { error: mockDb.upload.shift() ?? null };
        },
        createSignedUrls: async (paths: string[], seconds: number) => {
          mockDb.calls.push(['sign', bucket, paths, seconds]);
          return {
            data: paths.map((p) =>
              p.includes('gone')
                ? { path: p, signedUrl: '', error: 'Either the object does not exist or you do not have access to it' }
                : { path: p, signedUrl: `https://files.test/${p}`, error: null },
            ),
            error: null,
          };
        },
      }),
    },
    functions: {
      invoke: async (name: string, opts: unknown) => {
        mockDb.calls.push(['invoke', name, opts]);
        if (name !== 'photo-process') return { data: null, error: null };
        return { data: null, error: null, ...(mockDb.process.shift() ?? { data: { note: 'ok' } }) };
      },
    },
  };
  return { getSupabase: () => client };
});

const mockFiles: Record<string, Uint8Array> = {};
const mockDeleted: string[] = [];
const mockSaves: { compress: number }[] = [];
const mockResize = jest.fn();
let mockSaved: Uint8Array[] = [];
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    uri: string;
    constructor(where: string) {
      this.uri = where;
    }
    get exists() {
      return true;
    }
    async bytes() {
      return mockFiles[this.uri];
    }
    delete() {
      mockDeleted.push(this.uri);
    }
  },
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      resize: (size: unknown) => mockResize(size),
      renderAsync: async () => ({
        saveAsync: async (o: { compress: number }) => {
          mockSaves.push(o);
          const uri = `file:///cache/out-${mockSaves.length}.jpg`;
          mockFiles[uri] = mockSaved[Math.min(mockSaves.length, mockSaved.length) - 1];
          return { uri, width: 10, height: 10 };
        },
      }),
    }),
  },
}));
const mockPicker = { camera: jest.fn(), library: jest.fn() };
jest.mock('expo-image-picker', () => ({
  CameraType: { front: 'front', back: 'back' },
  launchCameraAsync: (o: unknown) => mockPicker.camera(o),
  launchImageLibraryAsync: (o: unknown) => mockPicker.library(o),
}));

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
/** The smallest thing cleanJpeg accepts: a frame header, a scan and an end, plus what a phone adds. */
function jpegWith(width: number, height: number, padding = 8): Uint8Array {
  const frame = [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0];
  const head = [0xff, 0xd8, ...seg(0xe1, text('Exif GPS 40.7736 -73.9566')), ...seg(0xfe, text('phone 4417'))];
  const body = [...seg(0xc0, frame), ...seg(0xda, [1, 1, 0, 0, 63, 0])];
  const out = new Uint8Array(head.length + body.length + padding + 2 + 6);
  out.set(head);
  out.set(body, head.length);
  out.fill(0x11, head.length + body.length, head.length + body.length + padding);
  out.set([0xff, 0xd9, ...text('MOTION')], head.length + body.length + padding);
  return out;
}
const asText = (b: Uint8Array) => String.fromCharCode(...b.subarray(0, 4000));

const row = (over: Record<string, unknown> = {}) => ({
  photo_id: 'p1',
  checkin_id: 'c1',
  kind: 'court',
  source: 'camera',
  state: 'ready',
  share_friends: true,
  gallery_opt_in: false,
  gallery_state: 'none',
  full_path: 'u/p1-full.jpg',
  thumb_path: 'u/p1-thumb.jpg',
  width: 1600,
  height: 1200,
  ...over,
});
const names = () => mockDb.calls.map((c) => `${c[0]}:${c[1]}`);
const failure = async (work: Promise<unknown>) => (await work.catch((e: unknown) => e)) as PhotoError;

beforeEach(() => {
  mockDb.calls = [];
  mockDb.rpc = {};
  mockDb.upload = [];
  mockDb.process = [];
  mockDeleted.length = 0;
  mockSaves.length = 0;
  mockSaved = [jpegWith(1600, 1200)];
  mockResize.mockClear();
  mockPicker.camera.mockReset();
  mockPicker.library.mockReset();
  forgetLinksForTests();
});

describe('what leaves the phone', () => {
  it('strips with the same code as the server', () => {
    const server = path.join(__dirname, '../../../../supabase/functions/_shared/clean-jpeg.ts');
    const app = path.join(__dirname, '../photos/clean-jpeg.ts');
    expect(fs.readFileSync(app, 'utf8')).toBe(fs.readFileSync(server, 'utf8'));
  });

  it('is resized to 1600 px, holds only the picture, and leaves no copy with the place in it', async () => {
    const out = await preparePhoto({ uri: 'file:///cache/ImagePicker/a.jpg', width: 4032, height: 3024 });
    expect(mockResize).toHaveBeenCalledWith({ width: 1600 });
    expect(asText(mockFiles[out.uri])).toMatch(/GPS/);
    expect(asText(out.bytes)).not.toMatch(/GPS|Exif|4417|MOTION/);
    expect(out).toMatchObject({ width: 1600, height: 1200 });
    expect(mockDeleted).toEqual(['file:///cache/ImagePicker/a.jpg']);
    // Cleaning what is clean changes nothing.
    expect(cleanJpeg(out.bytes).bytes).toEqual(out.bytes);
  });

  it('keeps a small photo as it is, and sizes a portrait by its height', async () => {
    await preparePhoto({ uri: 'file:///cache/a.jpg', width: 1200, height: 900 });
    expect(mockResize).not.toHaveBeenCalled();
    await preparePhoto({ uri: 'file:///cache/a.jpg', width: 3024, height: 4032 });
    expect(mockResize).toHaveBeenCalledWith({ height: 1600 });
  });

  it('lowers the quality until it fits the 2 MB the bucket takes', async () => {
    mockSaved = [jpegWith(1600, 1200, MAX_BYTES), jpegWith(1600, 1200)];
    const out = await preparePhoto({ uri: 'file:///cache/a.jpg', width: 4032, height: 3024 });
    expect(mockSaves.map((s) => s.compress)).toEqual([0.8, 0.6]);
    expect(out.bytes.length).toBeLessThan(MAX_BYTES);
    expect(mockDeleted).toContain('file:///cache/out-1.jpg');
  });

  it('says so when the file is not a picture, and still deletes the working copy', async () => {
    mockSaved = [new Uint8Array(text('<html>'))];
    const e = await failure(preparePhoto({ uri: 'file:///cache/a.jpg', width: 500, height: 500 }));
    expect(e.code).toBe('bad_photo');
    expect(mockDeleted).toEqual(['file:///cache/a.jpg']);
  });

  it('never deletes a file outside the app cache', () => {
    discard('file:///var/mobile/Media/DCIM/IMG_1.HEIC');
    expect(mockDeleted).toEqual([]);
  });

  it('asks the camera for no metadata: back camera for the court, front for the player', async () => {
    mockPicker.camera.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickPhoto('court', 'camera')).toBeNull();
    expect(mockPicker.camera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraType: 'back', exif: false }));
    await pickPhoto('me', 'camera');
    expect(mockPicker.camera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraType: 'front' }));
    mockPicker.library.mockResolvedValue({ canceled: false, assets: [{ uri: 'x', width: 1, height: 2, fileName: 'IMG' }] });
    expect(await pickPhoto('me', 'library')).toEqual({ uri: 'x', width: 1, height: 2 });
  });
});

describe('adding a photo', () => {
  const add = {
    checkinId: 'c1',
    kind: 'court' as const,
    source: 'camera' as const,
    shareFriends: true,
    gallery: false,
    bytes: new Uint8Array([1, 2, 3]),
  };
  const resume = (): { current: Upload | null } => ({ current: null });
  beforeEach(() => {
    mockDb.rpc.start_photo = { data: [{ photo_id: 'p1', full_path: 'u/p1-full.jpg', thumb_path: 'u/p1-thumb.jpg' }] };
  });

  it('opens a slot, uploads the full photo once and never over another file, then asks for the check', async () => {
    mockDb.process = [{ data: { state: 'ready', gallery_state: 'none', note: 'face_found' } }];
    const keep = resume();
    expect(await addPhoto(add, keep)).toBe('face_found');
    expect(names()).toEqual(['rpc:start_photo', 'upload:court-photos', 'invoke:photo-process']);
    expect(mockDb.calls[0][2]).toEqual({
      p_checkin_id: 'c1',
      p_kind: 'court',
      p_source: 'camera',
      p_share_friends: true,
      p_gallery: false,
    });
    const [, , name, body, opts] = mockDb.calls[1];
    expect(name).toBe('u/p1-full.jpg');
    expect((body as ArrayBuffer).byteLength).toBe(3);
    expect(opts).toEqual({ contentType: 'image/jpeg', upsert: false });
    expect(mockDb.calls[2][2]).toEqual({ body: { photo_id: 'p1' } });
    expect(keep.current).toBeNull();
  });

  it('carries on after a failure: no second slot, and no second upload once it arrived', async () => {
    const keep = resume();
    mockDb.upload = [{ message: 'Network request failed' }];
    expect((await failure(addPhoto(add, keep))).code).toBe('offline');
    mockDb.process = [{ error: { context: { json: async () => ({ error: 'try_again' }) } } }];
    expect((await failure(addPhoto(add, keep))).code).toBe('try_again');
    expect(await addPhoto(add, keep)).toBe('ok');
    expect(names()).toEqual([
      'rpc:start_photo',
      'upload:court-photos',
      'upload:court-photos',
      'invoke:photo-process',
      'invoke:photo-process',
    ]);
  });

  it('reads "already exists" as arrived: only the answer was lost', async () => {
    mockDb.upload = [{ message: 'The resource already exists' }];
    expect(await addPhoto(add, resume())).toBe('ok');
  });

  it('starts over when the slot is gone or older than the server allows', async () => {
    const keep = resume();
    mockDb.process = [{ error: { context: { json: async () => ({ error: 'no_photo' }) } } }];
    expect((await failure(addPhoto(add, keep))).code).toBe('no_photo');
    expect(keep.current).toBeNull();
    const old = { current: { photoId: 'p0', path: 'u/p0', startedAt: Date.now() - 11 * 60_000, sent: true } };
    await addPhoto(add, old);
    expect(mockDb.calls.at(-1)![2]).toEqual({ body: { photo_id: 'p1' } });
  });

  it('treats an answer it does not know as held, never as public', async () => {
    mockDb.process = [{ data: { note: 'something_new' } }];
    expect(await addPhoto(add, resume())).toBe('held_for_review');
  });

  it.each([
    ['window_closed', 'window_closed'],
    ['venue_forbids', 'venue_forbids'],
    ['TypeError: Network request failed', 'offline'],
    ['too many photo_options attempts', 'rate_limited'],
  ])('maps "%s" to copy a player can act on', async (message, code) => {
    mockDb.rpc.start_photo = { error: { message } };
    const e = await failure(addPhoto(add, resume()));
    expect(e.code).toBe(code);
    expect(e.message).not.toContain('_');
    expect(errorCode(message)).toBe(code);
  });
});

describe('reading photos', () => {
  it('signs thumbnails for an hour, together, and uses the links again', async () => {
    mockDb.rpc.my_photos = { data: [row(), row({ photo_id: 'p2', kind: 'me', thumb_path: 'u/p2-thumb.jpg' })] };
    const mine = await loadMyPhotos(['c1']);
    await loadMyPhotos(['c1']);
    expect(mine.map((p) => p.thumbUrl)).toEqual(['https://files.test/u/p1-thumb.jpg', 'https://files.test/u/p2-thumb.jpg']);
    const signed = mockDb.calls.filter((c) => c[0] === 'sign');
    expect(signed).toEqual([['sign', 'court-photos', ['u/p1-thumb.jpg', 'u/p2-thumb.jpg'], 3600]]);
  });

  it('leaves out an unfinished upload, and shows one never processed from its original', async () => {
    mockDb.rpc.my_photos = {
      data: [
        row({ state: 'uploading' }),
        row({ photo_id: 'p2', state: 'held', width: null, height: null, full_path: 'u/p2-full.jpg' }),
        row({ photo_id: 'p3', state: 'removed', full_path: null, thumb_path: null }),
      ],
    };
    const mine = await loadMyPhotos(null);
    expect(mine.map((p) => [p.id, p.thumbUrl])).toEqual([
      ['p2', 'https://files.test/u/p2-full.jpg'],
      ['p3', null],
    ]);
  });

  it('drops a friend or gallery photo whose file is gone', async () => {
    mockDb.rpc.friends_photos = { data: [row(), row({ photo_id: 'p2', thumb_path: 'u/gone.jpg' })] };
    expect((await loadFriendPhotos(['c1'])).map((p) => p.id)).toEqual(['p1']);
    mockDb.rpc.court_gallery = {
      data: [{ gallery_id: 'g1', month: '2026-12-01', thumb_path: 'k/g1-thumb.jpg', full_path: 'k/g1-full.jpg', width: 4, height: 3 }],
    };
    expect(await loadCourtGallery('k')).toEqual([
      { id: 'g1', month: '2026-12-01', width: 4, height: 3, thumbUrl: 'https://files.test/k/g1-thumb.jpg', fullPath: 'k/g1-full.jpg' },
    ]);
    expect(mockDb.calls.at(-1)!.slice(0, 2)).toEqual(['sign', 'court-gallery']);
  });

  it('asks for nothing when there is nothing to ask about', async () => {
    expect(await loadFriendPhotos([])).toEqual([]);
    expect(await loadMyPhotos([])).toEqual([]);
    expect((await loadPhotoOptions([])).size).toBe(0);
    mockDb.rpc.court_gallery = { data: [] };
    expect(await loadCourtGallery('k')).toEqual([]);
    expect(names()).toEqual(['rpc:court_gallery']);
  });

  it('reads what a check-in can still take', async () => {
    mockDb.rpc.photo_options = {
      data: [
        {
          checkin_id: 'c1',
          venue_forbids: false,
          court_camera: false,
          court_library: false,
          me_camera: true,
          me_library: true,
          gallery: false,
        },
      ],
    };
    expect((await loadPhotoOptions(['c1'])).get('c1')).toEqual({
      checkinId: 'c1',
      venueForbids: false,
      camera: ['me'],
      library: ['me'],
      gallery: false,
    });
  });
});

describe('reporting', () => {
  it('sends the report, then wakes the moderators', async () => {
    await reportPhoto('g1', 'privacy');
    expect(mockDb.calls).toEqual([
      ['rpc', 'report_content', { p_kind: 'photo', p_target: 'g1', p_reason: 'privacy' }],
      ['invoke', 'report-alert', { method: 'POST' }],
    ]);
  });

  it('points to email past the daily limit, and wakes nobody', async () => {
    mockDb.rpc.report_content = { error: { message: 'too many report attempts' } };
    await expect(reportPhoto('g1', 'spam')).rejects.toThrow(/hello@playpaume.com/);
    expect(names()).toEqual(['rpc:report_content']);
  });
});

describe('words', () => {
  const photo = (over: Partial<MyPhoto>): MyPhoto => ({
    id: 'p',
    checkinId: 'c',
    kind: 'court',
    source: 'camera',
    state: 'ready',
    shareFriends: true,
    galleryOptIn: false,
    galleryState: 'none',
    width: 1,
    height: 1,
    thumbUrl: null,
    fullPath: null,
    ...over,
  });

  it('never says a photo is public before it is', () => {
    expect(copy.photoStatus(photo({ state: 'held' }))).toMatch(/^Only you/);
    expect(copy.photoStatus(photo({ state: 'screening' }))).toMatch(/Only you/);
    expect(copy.photoStatus(photo({ shareFriends: false }))).toBe('Only you can see it.');
    expect(copy.photoStatus(photo({ galleryState: 'queued' }))).toMatch(/Waiting for a look/);
    expect(copy.photoStatus(photo({ galleryState: 'approved' }))).toMatch(/without your name/);
    expect(copy.resultLine('held_for_review', { shareFriends: true, gallery: true })).toMatch(/^Only you/);
    expect(copy.resultLine('face_found', { shareFriends: false, gallery: true })).not.toMatch(/Friends/);
  });

  it('names a gallery photo by month, never by day or player', () => {
    expect(copy.galleryCaption('2026-12-01')).toBe('A player, December 2026');
  });

  it('has no em dashes and no words in capitals', () => {
    const all = JSON.stringify([copy, copy.photoErrorCopy('photos_off'), copy.photoErrorCopy('bad_photo')]);
    expect(all).not.toContain(String.fromCharCode(0x2014));
    for (const r of copy.PHOTO_REPORT_REASONS) expect(r.label).not.toMatch(/\b[A-Z]{2,}\b/);
  });
});
