import { extractYoutubeChannelId, parseFeed, resolveFeedSource, type FeedItem, type FeedType } from './engage';

const UA = 'Mozilla/5.0 (compatible; DiscordOS-Feed/1.0)';
const MAX_BYTES = 3 * 1024 * 1024;

async function get(url: string, timeoutMs = 15_000): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok) throw new Error(`Die Quelle antwortet mit Fehler ${res.status}.`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new Error('Der Feed ist zu groß.');
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('Der Feed ist zu groß.');
  return text;
}

/** Löst die Eingabe in eine Feed-Adresse auf und prüft, ob dort ein lesbarer Feed liegt. */
export async function resolveAndCheckFeed(type: FeedType, source: string): Promise<{ feedUrl: string; title: string | null; items: FeedItem[] }> {
  const r = resolveFeedSource(type, source);
  let feedUrl = r.url;
  if (r.needsLookup) {
    const html = await get(r.url);
    const id = extractYoutubeChannelId(html);
    if (!id) throw new Error('Der YouTube-Kanal wurde nicht gefunden.');
    feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
  }
  const feed = await fetchFeed(feedUrl);
  return { feedUrl, title: feed.title ?? r.label, items: feed.items };
}

export async function fetchFeed(url: string): Promise<{ title: string | null; items: FeedItem[] }> {
  const xml = await get(url);
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) throw new Error('Unter dieser Adresse liegt kein RSS- oder Atom-Feed.');
  return parseFeed(xml);
}
