import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

const respond = (payload: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isUuid = (value: unknown): value is string =>
  typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (request.method !== 'POST') {
    return respond({ error: 'Method not allowed.' }, 405);
  }

  const projectUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!projectUrl || !serviceRoleKey) {
    return respond({ error: 'The metrics service is not configured.' }, 500);
  }

  try {
    const body: unknown = await request.json();
    if (!isRecord(body) || typeof body.action !== 'string') {
      return respond({ error: 'A valid action is required.' }, 400);
    }

    const adminClient = createClient(projectUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (body.action === 'reset_metrics') {
      const authorization = request.headers.get('Authorization') || '';
      const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!token) return respond({ error: 'Administrator sign-in is required.' }, 401);

      const { data: userData, error: userError } = await adminClient.auth.getUser(token);
      if (userError || !userData.user) {
        return respond({ error: 'Administrator sign-in is required.' }, 401);
      }

      const { data: isAdmin, error: roleError } = await adminClient.rpc('has_role', {
        _user_id: userData.user.id,
        _role: 'admin',
      });
      if (roleError) return respond({ error: 'Administrator access could not be verified.' }, 500);
      if (isAdmin !== true) return respond({ error: 'Administrator access is required.' }, 403);

      const { count, error } = await adminClient
        .from('ad_views')
        .delete({ count: 'exact' })
        .not('id', 'is', null);
      if (error) return respond({ error: 'Analytics history could not be cleared.' }, 500);

      return respond({ success: true, deletedCount: count ?? 0 });
    }

    if (body.action === 'record_view') {
      const { viewer_id, ad_id, earned, points_earned } = body;
      if (
        typeof viewer_id !== 'string'
        || viewer_id.length === 0
        || viewer_id.length > 160
        || !isUuid(ad_id)
        || typeof earned !== 'boolean'
        || typeof points_earned !== 'number'
        || !Number.isInteger(points_earned)
        || points_earned !== (earned ? 2 : 0)
      ) {
        return respond({ error: 'The view event is invalid.' }, 400);
      }

      const { data: advertisement, error: adError } = await adminClient
        .from('advertisements')
        .select('id')
        .eq('id', ad_id)
        .maybeSingle();
      if (adError) return respond({ error: 'The advertisement could not be checked.' }, 500);
      if (!advertisement) return respond({ error: 'The advertisement was not found.' }, 404);

      const { error: insertError } = await adminClient.from('ad_views').insert({
        viewer_id,
        ad_id,
        earned,
        points_earned,
      });
      if (insertError) return respond({ error: 'The view event could not be saved.' }, 500);

      return respond({ success: true });
    }

    return respond({ error: 'The requested action is not supported.' }, 400);
  } catch {
    console.error('RewardAD metrics operation failed.');
    return respond({ error: 'The metrics operation could not be completed.' }, 500);
  }
});