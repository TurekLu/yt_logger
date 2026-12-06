import type { ContentMeta } from "../shared/types";

function getMetaContent(itemprop: string): string | null {
  return document
    .querySelector(`meta[itemprop="${itemprop}"]`)
    ?.getAttribute("content") ?? null;
}

export function extractContentMetadata(
  contentId: string,
  durationSec: number | null
): ContentMeta {
  const title = (getMetaContent("name") ?? document.title)
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*-\s*YouTube$/, "");

  const channelName =
    document
      .querySelector('span[itemprop="author"] link[itemprop="name"]')
      ?.getAttribute("content") ?? "";

  // "genre" bywa puste dla wielu filmów  — to oczekiwane, nie błąd 
  const category = getMetaContent("genre");
  const publishedDate = getMetaContent("uploadDate");

  return {
    contentId,
    title,
    channelName,
    category,
    durationSec,
    publishedDate,
    fetchedAt: Date.now()
  };
}
