import { metric } from '@vercel/functions';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URL_UUID_RE =
  /(?:flowmusic\.(?:app|google)\/(?:song|clip|track)\/|clips\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

interface FlowClipQuery {
  queryKey?: unknown[];
  state?: {
    data?: Record<string, unknown> | null;
  };
}

function extractSongUuid(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  const match = URL_UUID_RE.exec(trimmed);
  return match ? match[1].toLowerCase() : null;
}

export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const reqUrl = new URL(request.url);
  const rawInput = reqUrl.searchParams.get('id') ?? reqUrl.searchParams.get('url');
  const songId = extractSongUuid(rawInput);

  if (!songId) {
    metric('flow_import.lookup', 1, { outcome: 'invalid' });
    metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'invalid' });
    return Response.json(
      { error: 'Please provide a valid Google Flow Music song link or UUID.' },
      { status: 400 }
    );
  }

  try {
    const pageUrl = `https://www.flowmusic.app/song/${songId}`;
    const upstream = await fetch(pageUrl, {
      headers: {
        'User-Agent': 'HYPERFREQ/1.0 (+https://hyperfreq.vercel.app)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });

    if (!upstream.ok) {
      metric('flow_import.lookup', 1, { outcome: 'upstream_error' });
      metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'upstream_error' });
      return Response.json(
        { error: `Could not load Flow Music page (HTTP ${upstream.status}). Ensure the song is set to Public.` },
        { status: upstream.status === 404 ? 404 : 502 }
      );
    }

    const html = await upstream.text();
    const nextDataMatch = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/i.exec(
      html
    );

    if (!nextDataMatch) {
      metric('flow_import.lookup', 1, { outcome: 'parse_error' });
      metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'parse_error' });
      return Response.json(
        { error: 'Could not read song metadata from that Flow Music link. Make sure the song is public.' },
        { status: 422 }
      );
    }

    const parsed = JSON.parse(nextDataMatch[1]) as {
      props?: { sdc?: { queryClient?: { queries?: FlowClipQuery[] } } };
    };
    const queries = parsed.props?.sdc?.queryClient?.queries ?? [];

    const clipQuery = queries.find(
      (q) => Array.isArray(q.queryKey) && q.queryKey[0] === 'clip' && q.state?.data
    );
    const userQuery = queries.find(
      (q) => Array.isArray(q.queryKey) && q.queryKey[0] === 'username' && q.state?.data
    );

    const clip = clipQuery?.state?.data;
    if (!clip) {
      metric('flow_import.lookup', 1, { outcome: 'private_or_missing' });
      metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'private_or_missing' });
      return Response.json(
        { error: 'Song metadata was not found. The track may be private or deleted.' },
        { status: 404 }
      );
    }

    const audioUrl =
      typeof clip.audio_url === 'string' && clip.audio_url.startsWith('https://media.flowmusic.app/')
        ? clip.audio_url
        : `https://media.flowmusic.app/clips/${songId}.m4a`;

    const wavUrl =
      typeof clip.wav_url === 'string' && clip.wav_url.startsWith('https://media.flowmusic.app/')
        ? clip.wav_url
        : null;

    const imageUrl =
      typeof clip.image_url === 'string' && clip.image_url.startsWith('https://media.flowmusic.app/')
        ? clip.image_url
        : null;

    const durationObj = clip.duration as { value?: string | number } | undefined;
    const durationSec = durationObj?.value ? Number(durationObj.value) : null;
    const username =
      typeof userQuery?.state?.data?.username === 'string'
        ? userQuery.state.data.username
        : 'Google Flow Music';

    const payload = {
      id: songId,
      title: typeof clip.title === 'string' && clip.title.trim() ? clip.title.trim() : 'FLOW TRACK',
      artist: username,
      genre:
        typeof clip.short_description === 'string' && clip.short_description.trim()
          ? clip.short_description.trim()
          : 'Google Flow Music',
      description:
        typeof clip.medium_description === 'string' && clip.medium_description.trim()
          ? clip.medium_description.trim()
          : 'Imported directly from a public Google Flow Music link.',
      durationSec: Number.isFinite(durationSec) ? durationSec : null,
      audioUrl,
      wavUrl,
      imageUrl,
      privacy: typeof clip.privacy === 'string' ? clip.privacy : 'public',
    };

    metric('flow_import.lookup', 1, { outcome: 'success' });
    metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'success' });

    return Response.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch {
    metric('flow_import.lookup', 1, { outcome: 'error' });
    metric('flow_import.duration_ms', performance.now() - startedAt, { outcome: 'error' });
    return Response.json(
      { error: 'Unexpected error fetching Google Flow Music link.' },
      { status: 500 }
    );
  }
}
