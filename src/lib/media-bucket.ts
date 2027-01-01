// Which Storage bucket a media path lives in (migration 0020): videos ({org}/{uuid}.mp4) in 'video',
// every picture (posters, logos, QR, photos, video thumbnails) in 'media'. Both buckets are public.
// Copied in supabase/functions/platform-delete-org/plan.ts (Deno cannot import from src/).
export type MediaBucket = "media" | "video";

export const bucketOf = (path: string): MediaBucket => (/\.mp4$/i.test(path) ? "video" : "media");
