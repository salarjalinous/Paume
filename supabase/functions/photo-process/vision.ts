// Google Cloud Vision, the automatic check every photo gets before anyone but its owner can see
// it (docs/specs/photos.md section 6 step 5). The image goes in the request only. Asked back:
// five likelihoods and how many faces there are, never where a face is or what it looks like.

/** What the database stores: SafeSearch likelihoods and a face count. */
export type Screen = {
  adult: string;
  spoof: string;
  medical: string;
  violence: string;
  racy: string;
  face_count: number;
};

export const VISION_URL = 'https://vision.googleapis.com/v1/images:annotate?fields=' + encodeURIComponent(
  'responses(error/code,safeSearchAnnotation(adult,spoof,medical,violence,racy),faceAnnotations/detectionConfidence)',
);

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The result, or null for anything but a complete answer: the photo then waits for a person. */
export function parseVision(body: unknown): Screen | null {
  const r = (body as { responses?: Record<string, unknown>[] } | null)?.responses?.[0];
  if (!r || r.error) return null;
  const s = r.safeSearchAnnotation as Record<string, unknown> | undefined;
  if (!s) return null;
  const at = (k: string) => (typeof s[k] === 'string' ? s[k] as string : 'UNKNOWN');
  const faces = r.faceAnnotations ?? [];
  if (!Array.isArray(faces)) return null;
  return {
    adult: at('adult'),
    spoof: at('spoof'),
    medical: at('medical'),
    violence: at('violence'),
    racy: at('racy'),
    face_count: faces.length,
  };
}

/**
 * Why Google refused, for the log: its fixed codes, such as API_KEY_INVALID or BILLING_DISABLED,
 * and the request fields it names. Never its message, which may quote what was sent.
 */
export function refusal(body: unknown): string {
  const e = (body as { error?: { status?: unknown; details?: unknown } } | null)?.error;
  const details = (Array.isArray(e?.details) ? e.details : []) as {
    reason?: unknown;
    fieldViolations?: { field?: unknown }[];
  }[];
  const codes = [
    e?.status,
    ...details.map((d) => d?.reason),
    ...details.flatMap((d) => Array.isArray(d?.fieldViolations) ? d.fieldViolations.map((v) => v?.field) : []),
  ];
  return codes.filter((c) => typeof c === 'string' && /^[\w.$[\]]{1,80}$/.test(c)).join(' ') || 'no reason given';
}

/** Screens one image. A server error is tried once more (Google does not bill failed calls). */
export async function screenWithVision(
  bytes: Uint8Array,
  apiKey: string | undefined,
  send: typeof fetch,
): Promise<Screen | null> {
  if (!apiKey) return null;
  const body = JSON.stringify({
    requests: [{
      image: { content: base64(bytes) },
      features: [{ type: 'SAFE_SEARCH_DETECTION' }, { type: 'FACE_DETECTION', maxResults: 10 }],
    }],
  });
  for (let attempt = 1;; attempt++) {
    try {
      const res = await send(VISION_URL, {
        method: 'POST',
        // In a header, not the URL, so the key never lands in a log of addresses.
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body,
      });
      if (res.ok) return parseVision(await res.json());
      console.error(`photo-process: Vision answered ${res.status} ${refusal(await res.json().catch(() => null))}`);
      if (res.status < 500) return null;
    } catch (e) {
      console.error('photo-process: Vision call failed', e instanceof Error ? e.name : '');
    }
    if (attempt === 2) return null;
  }
}
