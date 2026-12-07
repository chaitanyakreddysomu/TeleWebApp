// Edge Function (Deno runtime): proxies a playlist's cover image straight through from Telegram.
export default async (request, context) => {
  const url = new URL(request.url);
  const playlistId = url.searchParams.get('playlistId');
  if (!playlistId) return new Response('playlistId is required', { status: 400 });

  const SUPABASE_URL = Netlify.env.get('SUPABASE_URL');
  const SUPABASE_KEY = Netlify.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const BOT_TOKEN = Netlify.env.get('TELEGRAM_BOT_TOKEN');

  const sbRes = await fetch(
    `${SUPABASE_URL}/rest/v1/playlists?select=image_file_id&id=eq.${encodeURIComponent(playlistId)}`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
  );
  const rows = await sbRes.json();
  const fileId = rows[0]?.image_file_id;
  if (!fileId) return new Response('No image set for this playlist', { status: 404 });

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getFile?file_id=${fileId}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) return new Response('Could not resolve file from Telegram', { status: 502 });

  const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.result.file_path}`;
  const tgRes = await fetch(fileUrl);

  const headers = new Headers();
  headers.set('content-type', tgRes.headers.get('content-type') || 'image/jpeg');
  headers.set('cache-control', 'public, max-age=86400');
  if (tgRes.headers.get('content-length')) headers.set('content-length', tgRes.headers.get('content-length'));

  return new Response(tgRes.body, { status: tgRes.status, headers });
};
