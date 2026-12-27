// The file that goes on a Maschine+'s USB stick, as this copy of the app offers
// it. The build puts it beside a small manifest (packages/maschine-plus/scripts/
// build-target.sh writes both); a copy of the app built without it has neither,
// and then there is nothing to offer.

export const STICK_FILE = 'pt-maschine-stick.tar.gz';
export const STICK_HREF = `/maschine/${STICK_FILE}`;
export const STICK_MANIFEST_HREF = '/maschine/pt-maschine-stick.json';
/** The guide's step that uses the file. */
export const STICK_GUIDE_HREF = '/docs/modules/maschineControl#setup';

export interface StickManifest {
  file: string;
  bytes: number;
  sha256: string;
  /** The commit it was built from. */
  commit: string;
}

/** The manifest in `value`, or null if it is anything else. PURE. */
export function readStickManifest(value: unknown): StickManifest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { file, bytes, sha256, commit } = value as Record<string, unknown>;
  if (file !== STICK_FILE) return null;
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes <= 0) return null;
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) return null;
  return { file, bytes, sha256, commit };
}

/** Ask this copy of the app for its manifest. Null when it has none. */
export async function fetchStickManifest(get: typeof fetch = fetch): Promise<StickManifest | null> {
  try {
    const res = await get(STICK_MANIFEST_HREF, { cache: 'no-store' });
    return res.ok ? readStickManifest(await res.json()) : null;
  } catch {
    return null; // offline, or a page where the manifest should be
  }
}

/** `3.2 MB`. PURE. */
export function stickSize(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** The one line that checks a downloaded copy, for Terminal on a Mac. PURE. */
export function stickCheckLine(sha256: string): string {
  return `cd ~/Downloads && echo "${sha256}  ${STICK_FILE}" | shasum -a 256 -c`;
}
