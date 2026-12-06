// Edge Function (Deno runtime): streams audio bytes straight through from Telegram,
// so there's no response-size cap like standard Netlify Functions have.
export default async (request, context) => {
  const url = new URL(request.url);
  const episodeId = url.searchParams.get('episodeId');
  if (!episodeId) return new Response('episodeId is required', { status: 400 });

  const SUPABASE_URL = Netlify.env.get('SUPABASE_URL');
  const SUPABASE_KEY = Netlify.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const BOT_TOKEN = Netlify.env.get('TELEGRAM_BOT_TOKEN');

  const sbRes = await fetch(
    `${SUPABASE_URL}/rest/v1/episodes?select=file_id&id=eq.${encodeURIComponent(episodeId)}`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
  );
  const rows = await sbRes.json();
  const fileId = rows[0]?.file_id;
  if (!fileId) return new Response('Episode not found', { status: 404 });

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getFile?file_id=${fileId}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) return new Response('Could not resolve file from Telegram', { status: 502 });

  const fileUrl = `https://api.telegram.org/file/bot${BOT_TOKEN}/${fileInfo.result.file_path}`;
  const range = request.headers.get('range');
  const tgRes = await fetch(fileUrl, range ? { headers: { range } } : {});

  const headers = new Headers();
  headers.set('content-type', tgRes.headers.get('content-type') || 'audio/mpeg');
  headers.set('accept-ranges', 'bytes');
  if (tgRes.headers.get('content-length')) headers.set('content-length', tgRes.headers.get('content-length'));
  if (tgRes.headers.get('content-range')) headers.set('content-range', tgRes.headers.get('content-range'));

  return new Response(tgRes.body, { status: tgRes.status, headers });
};
