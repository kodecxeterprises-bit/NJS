
import { createClient } from '@supabase/supabase-js';
import { generateAIText } from './ai-provider';
import { searchOpenStreetMap, searchWikidata } from './business-discovery';

type Env = {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  GEMINI_API_KEY?: string;
};

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

const client = (env: Env) =>
  createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

async function identity(request: Request, env: Env) {
  const token = request.headers
    .get('Authorization')
    ?.replace(/^Bearer\s+/i, '')
    .trim();

  if (!token) {
    return { error: reply({ error: 'Not authenticated' }, 401) } as const;
  }

  const db = client(env);
  const { data, error } = await db.auth.getUser(token);

  if (error || !data.user) {
    return {
      error: reply({ error: 'Invalid or expired session' }, 401),
    } as const;
  }

  return { db, user: data.user } as const;
}

const parseBody = async (request: Request) => {
  try {
    const body = await request.json();

    return body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, any>)
      : null;
  } catch {
    return null;
  }
};

const businessFor = async (db: any, userId: string) =>
  db.from('business_profiles').select('*').eq('owner_id', userId).maybeSingle();

const mapBusiness = (b: any) =>
  b
    ? {
        id: b.id,
        userId: b.owner_id,
        businessName: b.business_name,
        businessType: b.business_type,
        industry: b.industry,
        country: b.country,
        city: b.city,
        website: b.website,
        phone: b.phone,
        businessDescription: b.business_description,
        products: b.products ?? [],
        services: b.services ?? [],
        capabilities: b.capabilities ?? [],
        offers: b.offers ?? [],
        needs: b.needs ?? [],
        targetCustomers: b.target_customers ?? [],
        targetSuppliers: b.target_suppliers ?? [],
        targetManufacturers: b.target_manufacturers ?? [],
        targetPartners: b.target_partners ?? [],
        targetMarkets: b.target_markets ?? [],
        businessGoals: b.business_goals ?? [],
        businessKeywords: b.business_keywords ?? [],
        isVerified: b.is_verified,
        onboardingStep: b.onboarding_step,
        onboardingCompleted: b.onboarding_completed,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
      }
    : null;

const mapPublicBusiness = (b: any) =>
  b
    ? {
        id: b.id,
        businessName: b.business_name,
        businessType: b.business_type,
        industry: b.industry,
        country: b.country,
        city: b.city,
        website: b.website,
        businessDescription: b.business_description,
        products: b.products ?? [],
        services: b.services ?? [],
        capabilities: b.capabilities ?? [],
        offers: b.offers ?? [],
        needs: b.needs ?? [],
        targetMarkets: b.target_markets ?? [],
        isVerified: b.is_verified === true,
        createdAt: b.created_at,
      }
    : null;

const mapOpportunity = (o: any, business?: any) => ({
  id: o.id,
  userId: o.owner_id,
  businessId: business?.id ?? '',
  businessName: business?.business_name ?? '',
  title: o.title,
  category: o.category,
  description: o.description,
  whatTheyNeed: o.what_they_need,
  location: [o.city, o.country].filter(Boolean).join(', '),
  quantity: o.quantity,
  budget: o.budget,
  timeline: o.timeline,
  requirements: o.requirements,
  status: o.status,
  responsesCount: 0,
  createdAt: o.created_at,
  updatedAt: o.updated_at,
});

async function ai(env: Env, prompt: string): Promise<string | null> {
  return generateAIText(env, prompt);
}

const DEFAULT_PREFERENCES = {
  aiRigor: 'standard',
  autoSignalExtraction: true,
  notifyConnectionRequests: true,
  notifyOpportunities: true,
  notifyMessages: true,
};

async function loadPreferences(db: any, userId: string) {
  const { data, error } = await db
    .from('user_preferences')
    .select('ai_rigor,auto_signal_extraction,notify_connection_requests,notify_opportunities,notify_messages')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) throw error;

  return {
    aiRigor: data?.ai_rigor ?? DEFAULT_PREFERENCES.aiRigor,
    autoSignalExtraction: data?.auto_signal_extraction ?? DEFAULT_PREFERENCES.autoSignalExtraction,
    notifyConnectionRequests: data?.notify_connection_requests ?? DEFAULT_PREFERENCES.notifyConnectionRequests,
    notifyOpportunities: data?.notify_opportunities ?? DEFAULT_PREFERENCES.notifyOpportunities,
    notifyMessages: data?.notify_messages ?? DEFAULT_PREFERENCES.notifyMessages,
  };
}

function safeJson(text: string, fallback: any) {
  try {
    const clean = text
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');

    return JSON.parse(clean);
  } catch {
    return fallback;
  }
}

export async function handleAppApi(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (!path.startsWith('/api/')) return null;

  const auth = await identity(request, env);

  if ('error' in auth) return auth.error ?? null;

  const { db, user } = auth;

  // Only sourcing brief parsing and the general NJS help assistant are free AI endpoints.
  // Every other /api/ai route is protected by a server-side paid-plan entitlement check.
  const isFreeAiRoute = path === '/api/ai/parse-brief' || path === '/api/ai/site-assistant';
  if ((path.startsWith('/api/ai/') && !isFreeAiRoute) || path === '/api/leads/generate') {
    const { data: subscriptions, error: subscriptionError } = await db
      .from('subscriptions')
      .select('plan_code, status, current_period_end')
      .eq('user_id', user.id)
      .in('status', ['active', 'non_renewing', 'past_due'])
      .order('created_at', { ascending: false })
      .limit(5);

    if (subscriptionError) {
      console.error('Could not verify AI subscription entitlement:', subscriptionError);
      return reply({ error: 'We could not verify your subscription. Please try again shortly.' }, 503);
    }

    const now = Date.now();
    const hasPaidAiAccess = (subscriptions ?? []).some((subscription: any) => {
      const paidPlan = /^(pro|enterprise)_(monthly|annual)$/.test(String(subscription.plan_code ?? ''));
      const validStatus = ['active', 'non_renewing', 'past_due'].includes(subscription.status);
      const periodValid = !subscription.current_period_end || Date.parse(subscription.current_period_end) > now;
      return paidPlan && validStatus && periodValid;
    });

    if (!hasPaidAiAccess) {
      return reply({
        error: 'This AI tool is available on NJS Pro and Enterprise plans.',
        code: 'PREMIUM_REQUIRED',
        upgradePath: '/pricing',
      }, 403);
    }
  }

  const body =
    method === 'GET' || method === 'HEAD'
      ? {}
      : await parseBody(request);

  if (method !== 'GET' && method !== 'HEAD' && !body) {
    return reply({ error: 'Invalid JSON body' }, 400);
  }

  if (path === '/api/preferences' && method === 'GET') {
    try {
      return reply({ preferences: await loadPreferences(db, user.id) });
    } catch (error) {
      console.error('Could not load user preferences:', error);
      return reply({ error: 'Could not load your preferences' }, 500);
    }
  }

  if (path === '/api/preferences' && method === 'PUT') {
    const aiRigor = String(body!.aiRigor ?? DEFAULT_PREFERENCES.aiRigor);
    if (!['standard', 'broad', 'strict'].includes(aiRigor)) {
      return reply({ error: 'Invalid AI matching preference' }, 400);
    }

    const values = {
      user_id: user.id,
      ai_rigor: aiRigor,
      auto_signal_extraction: typeof body!.autoSignalExtraction === 'boolean'
        ? body!.autoSignalExtraction : DEFAULT_PREFERENCES.autoSignalExtraction,
      notify_connection_requests: typeof body!.notifyConnectionRequests === 'boolean'
        ? body!.notifyConnectionRequests : DEFAULT_PREFERENCES.notifyConnectionRequests,
      notify_opportunities: typeof body!.notifyOpportunities === 'boolean'
        ? body!.notifyOpportunities : DEFAULT_PREFERENCES.notifyOpportunities,
      notify_messages: typeof body!.notifyMessages === 'boolean'
        ? body!.notifyMessages : DEFAULT_PREFERENCES.notifyMessages,
      updated_at: new Date().toISOString(),
    };

    const { error } = await db.from('user_preferences').upsert(values, { onConflict: 'user_id' });
    if (error) {
      console.error('Could not save user preferences:', error);
      return reply({ error: 'Could not save your preferences' }, 500);
    }

    return reply({
      success: true,
      preferences: {
        aiRigor: values.ai_rigor,
        autoSignalExtraction: values.auto_signal_extraction,
        notifyConnectionRequests: values.notify_connection_requests,
        notifyOpportunities: values.notify_opportunities,
        notifyMessages: values.notify_messages,
      },
    });
  }

  if (path === '/api/business/me' && method === 'GET') {
    const { data, error } = await businessFor(db, user.id);

    if (error) {
      return reply({ error: 'Could not load business profile' }, 500);
    }

    return reply({ businessProfile: mapBusiness(data) });
  }

  if (path === '/api/business/all' && method === 'GET') {
    let q = db
      .from('business_profiles')
      .select('*')
      .eq('onboarding_completed', true)
      .neq('owner_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    const industry = url.searchParams.get('industry');
    const location = url.searchParams.get('location');
    const type = url.searchParams.get('type');
    const search = (url.searchParams.get('query') ?? '').trim();

    if (industry && industry !== 'All Industries') {
      q = q.ilike('industry', `%${industry}%`);
    }

    if (type && type !== 'All Types') {
      q = q.ilike('business_type', `%${type}%`);
    }

    if (location && location !== 'Global') {
      q = q.or(
        `country.ilike.%${location}%,city.ilike.%${location}%`,
      );
    }

    const { data, error } = await q;

    if (error) {
      return reply({ error: 'Could not discover businesses' }, 500);
    }

    const rows = (data ?? []).filter(
      (b: any) =>
        !search ||
        [
          b.business_name,
          b.business_description,
          b.industry,
          ...(b.business_keywords ?? []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase()),
    );

    return reply({ businesses: rows.map(mapPublicBusiness) });
  }

  if (path === '/api/dashboard/stats' && method === 'GET') {
    const [
      business,
      connections,
      opportunities,
      notifications,
      leads,
    ] = await Promise.all([
      businessFor(db, user.id),
      db
        .from('connections')
        .select('id,status', { count: 'exact' })
        .or(`requester_id.eq.${user.id},recipient_id.eq.${user.id}`),
      db
        .from('opportunities')
        .select('id', { count: 'exact' })
        .eq('owner_id', user.id),
      db
        .from('notifications')
        .select('id', { count: 'exact' })
        .eq('user_id', user.id)
        .eq('is_read', false),
      db
        .from('saved_leads')
        .select('id', { count: 'exact' })
        .eq('user_id', user.id),
    ]);

    if (
      [business, connections, opportunities, notifications, leads].some(
        (result: any) => result.error,
      )
    ) {
      return reply({ error: 'Could not load dashboard statistics' }, 500);
    }

    return reply({
      matchesCount: 0,
      activeConnectionsCount: (connections.data ?? []).filter(
        (item: any) => item.status === 'accepted',
      ).length,
      savedLeadsCount: leads.count ?? 0,
      openOpportunitiesCount: opportunities.count ?? 0,
    });
  }

  if (path === '/api/opportunities' && method === 'GET') {
    const { data, error } = await db
      .from('opportunities')
      .select('*')
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return reply({ error: 'Could not load opportunities' }, 500);
    }

    const ids = [
      ...new Set((data ?? []).map((item: any) => item.owner_id)),
    ];

    const { data: businesses } = ids.length
      ? await db
          .from('business_profiles')
          .select('id,owner_id,business_name')
          .in('owner_id', ids)
      : { data: [] };

    const byOwner = new Map(
      (businesses ?? []).map((business: any) => [
        business.owner_id,
        business,
      ]),
    );

    return reply({
      opportunities: (data ?? []).map((opportunity: any) =>
        mapOpportunity(opportunity, byOwner.get(opportunity.owner_id)),
      ),
    });
  }

  if (path === '/api/opportunities' && method === 'POST') {
    const { data: business } = await businessFor(db, user.id);

    if (!business) {
      return reply(
        { error: 'Complete your business profile before posting an opportunity' },
        409,
      );
    }

    const title = String(body!.title ?? '').trim();

    if (!title) {
      return reply({ error: 'Opportunity title is required' }, 400);
    }

    const { data, error } = await db
      .from('opportunities')
      .insert({
        owner_id: user.id,
        title: title.slice(0, 180),
        category: String(body!.category ?? ''),
        description: String(body!.description ?? ''),
        what_they_need: String(
          body!.whatTheyNeed ?? body!.description ?? '',
        ),
        country: String(body!.location ?? '').includes(',')
          ? String(body!.location).split(',').slice(1).join(',').trim()
          : business.country,
        city: String(body!.location ?? '').includes(',')
          ? String(body!.location).split(',')[0].trim()
          : body!.location && body!.location !== 'Global'
            ? String(body!.location)
            : business.city,
        quantity: body!.quantity ?? null,
        budget: body!.budget ?? null,
        timeline: body!.timeline ?? null,
        requirements: body!.requirements ?? null,
      })
      .select('*')
      .single();

    if (error) {
      return reply({ error: 'Could not create opportunity' }, 500);
    }

    return reply(
      { success: true, opportunity: mapOpportunity(data, business) },
      201,
    );
  }

  const opportunityMatch = path.match(
    /^\/api\/opportunities\/([^/]+)(?:\/(respond))?$/,
  );

  if (
    opportunityMatch &&
    method === 'DELETE' &&
    !opportunityMatch[2]
  ) {
    const { data, error } = await db
      .from('opportunities')
      .delete()
      .eq('id', opportunityMatch[1])
      .eq('owner_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      return reply({ error: 'Could not delete opportunity' }, 500);
    }

    if (!data) {
      return reply({ error: 'Opportunity not found' }, 404);
    }

    return reply({ success: true });
  }

  if (
    opportunityMatch &&
    method === 'POST' &&
    opportunityMatch[2]
  ) {
    const pitch = String(body!.pitch ?? '').trim();

    if (!pitch) {
      return reply({ error: 'A response message is required' }, 400);
    }

    const { data: target } = await db
      .from('opportunities')
      .select('id,owner_id,status')
      .eq('id', opportunityMatch[1])
      .maybeSingle();

    if (!target || target.status !== 'open') {
      return reply({ error: 'This opportunity is no longer available' }, 404);
    }

    if (target.owner_id === user.id) {
      return reply(
        { error: 'You cannot respond to your own opportunity' },
        403,
      );
    }

    const { data, error } = await db
      .from('opportunity_responses')
      .insert({
        opportunity_id: opportunityMatch[1],
        responder_id: user.id,
        pitch,
        budget_quote: body!.budgetQuote ?? null,
      })
      .select('id')
      .single();

    if (error) {
      return reply(
        {
          error:
            error.code === '23505'
              ? 'You have already responded to this opportunity'
              : 'Could not submit response',
        },
        error.code === '23505' ? 409 : 500,
      );
    }

    return reply({ success: true, response: data }, 201);
  }

  if (path === '/api/leads/saved' && method === 'GET') {
    const { data, error } = await db
      .from('saved_leads')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      return reply({ error: 'Could not load saved leads' }, 500);
    }

    return reply({
      leads: (data ?? []).map((item: any) => ({
        id: item.id,
        userId: item.user_id,
        targetBusinessId: item.target_business_id,
        companyName: item.company_name,
        domain: item.domain,
        contactName: item.contact_name,
        contactRole: item.contact_role,
        location: item.location,
        industry: item.industry,
        score: item.score,
        notes: item.notes,
        tags: item.tags ?? [],
        createdAt: item.created_at,
      })),
    });
  }

  if (path === '/api/leads/save' && method === 'POST') {
    const name = String(
      body!.companyName ?? body!.lead?.companyName ?? '',
    ).trim();

    if (!name) {
      return reply({ error: 'Company name is required' }, 400);
    }

    const targetId = body!.targetBusinessId ?? null;
    let saved: any = null;

    if (targetId) {
      const existing = await db
        .from('saved_leads')
        .select('id')
        .eq('user_id', user.id)
        .eq('target_business_id', targetId)
        .maybeSingle();

      if (existing.error) {
        return reply({ error: 'Could not check saved lead' }, 500);
      }

      if (existing.data) {
        const updated = await db
          .from('saved_leads')
          .update({
            company_name: name,
            domain: body!.domain ?? null,
            contact_name: body!.contactName ?? null,
            contact_role: body!.contactRole ?? null,
            location: body!.location ?? null,
            industry: body!.industry ?? null,
            score: body!.score ?? null,
            notes: body!.notes ?? null,
            tags: body!.tags ?? [],
          })
          .eq('id', existing.data.id)
          .eq('user_id', user.id)
          .select('*')
          .single();

        if (updated.error) {
          return reply({ error: 'Could not update saved lead' }, 500);
        }

        saved = updated.data;
      }
    }

    if (!saved) {
      const inserted = await db
        .from('saved_leads')
        .insert({
          user_id: user.id,
          target_business_id: targetId,
          company_name: name,
          domain: body!.domain ?? null,
          contact_name: body!.contactName ?? null,
          contact_role: body!.contactRole ?? null,
          location: body!.location ?? null,
          industry: body!.industry ?? null,
          score: body!.score ?? null,
          notes: body!.notes ?? null,
          tags: body!.tags ?? [],
        })
        .select('*')
        .single();

      if (inserted.error) {
        return reply({ error: 'Could not save lead' }, 500);
      }

      saved = inserted.data;
    }

    return reply({ success: true, lead: saved }, 201);
  }

  const savedMatch = path.match(/^\/api\/leads\/saved\/([^/]+)$/);

  if (savedMatch && method === 'DELETE') {
    const { data, error } = await db
      .from('saved_leads')
      .delete()
      .eq('id', savedMatch[1])
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      return reply({ error: 'Could not remove saved lead' }, 500);
    }

    if (!data) {
      return reply({ error: 'Saved lead not found' }, 404);
    }

    return reply({ success: true });
  }

  if (path === '/api/leads/generate' && method === 'POST') {
    const query = [body!.query, body!.industry, body!.businessType, body!.requirements]
      .filter(Boolean).map((value: unknown) => String(value).trim()).filter(Boolean).join(' ').slice(0, 320);
    const location = String(body!.location ?? '').trim().slice(0, 120);
    const requestedScope = String(body!.source ?? 'all');
    // Keep older clients working: the previous "web" source selector now uses OpenStreetMap.
    const scope = requestedScope === 'web' || requestedScope === 'google_maps' ? 'openstreetmap' : requestedScope;
    const allowedScopes = ['all', 'njs', 'openstreetmap', 'wikidata', 'overture'];

    if (!query) return reply({ error: 'Describe the leads you need' }, 400);
    if (!allowedScopes.includes(scope)) return reply({ error: 'Choose a supported discovery source' }, 400);

    const includeNjs = scope === 'all' || scope === 'njs';
    const includeOsm = scope === 'all' || scope === 'openstreetmap';
    const includeWikidata = scope === 'all' || scope === 'wikidata';
    const providers = {
      njs: { configured: true, searched: false, count: 0 },
      openstreetmap: { configured: true, searched: false, count: 0 },
      wikidata: { configured: true, searched: false, count: 0 },
      overture: { configured: true, searched: false, count: 0 },
    };
    const warnings: string[] = [];
    const searches: Promise<any[]>[] = [];

    if (includeNjs) {
      searches.push((async () => {
        const { data, error } = await db.from('business_profiles')
          .select('*').eq('onboarding_completed', true).neq('owner_id', user.id).limit(100);
        if (error) throw error;
        const terms = [query, location].join(' ').toLowerCase().split(/\W+/).filter((term: string) => term.length > 2);
        const matches = (data ?? []).map((business: any) => ({
          business,
          score: terms.filter((term: string) => [
            business.business_name, business.industry, business.business_type, business.city,
            business.country, business.business_description, ...(business.products ?? []),
            ...(business.services ?? []), ...(business.business_keywords ?? []),
          ].join(' ').toLowerCase().includes(term)).length,
        })).filter((item: any) => item.score > 0).sort((a: any, b: any) => b.score - a.score).slice(0, 20);
        providers.njs.searched = true;
        providers.njs.count = matches.length;
        return matches.map((item: any) => ({
          id: item.business.id, businessName: item.business.business_name, website: item.business.website,
          industry: item.business.industry, city: item.business.city, country: item.business.country,
          source: 'njs', sourceLabel: 'NJS Community', isVerified: item.business.is_verified === true,
          businessProfile: mapPublicBusiness(item.business),
        }));
      })());
    }

    if (includeOsm) {
      searches.push(searchOpenStreetMap(query, location).then((results) => {
        providers.openstreetmap.searched = true;
        providers.openstreetmap.count = results.length;
        return results;
      }));
    }

    if (includeWikidata) {
      searches.push(searchWikidata(query, location).then((results) => {
        providers.wikidata.searched = true;
        providers.wikidata.count = results.length;
        return results;
      }));
    }

    const settled = await Promise.allSettled(searches);
    const collected: any[] = [];
    for (const result of settled) {
      if (result.status === 'fulfilled') collected.push(...result.value);
      else {
        const message = result.reason instanceof Error ? result.reason.message : 'A discovery provider failed.';
        console.error('[NJS Global Discovery]', message);
        warnings.push(message);
      }
    }

    const seen = new Set<string>();
    const leads = collected.filter((lead) => {
      const key = String(lead.businessName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 30);

    return reply({
      leads, total: leads.length, sourceScope: scope, providers, warnings,
      attribution: [includeOsm ? '© OpenStreetMap contributors' : '', includeWikidata ? 'Wikidata data; see https://www.wikidata.org/wiki/Wikidata:Licensing' : ''].filter(Boolean).join(' · ') || undefined,
    });
  }

  // NJS Global Connect: save an inquiry against an external listing and hand the user off
  // to a verified public contact channel. A handoff is not proof of delivery or receipt.
  if (path === '/api/global-connect/inquiries' && method === 'GET') {
    const { data, error } = await db
      .from('external_business_inquiries')
      .select('id,business_name,source,source_listing_id,industry,location,contact_method,status,message,created_at,handed_off_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      console.error('Global Connect inquiry history failed:', error);
      return reply({ error: 'Could not load your Global Connect inquiries.' }, 500);
    }

    return reply({ inquiries: data ?? [] });
  }

  if (path === '/api/global-connect/inquiries' && method === 'POST') {
    const businessName = String(body!.businessName ?? '').trim().slice(0, 180);
    const source = String(body!.source ?? '');
    const sourceListingId = String(body!.sourceListingId ?? '').trim().slice(0, 300);
    const message = String(body!.message ?? '').trim().slice(0, 5000);
    const contactMethod = String(body!.contactMethod ?? '');
    const phone = String(body!.phone ?? '').trim().slice(0, 80);
    const email = String(body!.email ?? '').trim().slice(0, 254);
    const website = String(body!.website ?? '').trim().slice(0, 1000);
    const industry = String(body!.industry ?? '').trim().slice(0, 120);
    const location = String(body!.location ?? '').trim().slice(0, 180);

    if (!businessName || !sourceListingId || !message) {
      return reply({ error: 'Business, listing reference and inquiry message are required.' }, 400);
    }
    if (!['openstreetmap', 'wikidata', 'overture'].includes(source)) {
      return reply({ error: 'Only external business listings can use the external inquiry relay.' }, 400);
    }
    if (message.length < 10) {
      return reply({ error: 'Please write a little more so the business understands your inquiry.' }, 400);
    }

    const phoneDigits = phone.replace(/[^0-9]/g, '');
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    let safeWebsite = '';
    try {
      const parsedWebsite = new URL(website);
      if (parsedWebsite.protocol === 'https:' || parsedWebsite.protocol === 'http:') {
        safeWebsite = parsedWebsite.toString();
      }
    } catch {
      safeWebsite = '';
    }

    const contactLinks: Record<string, string> = {};
    if (phoneDigits.length >= 7) {
      contactLinks.phone = `tel:${phone.trim().startsWith('+') ? '+' : ''}${phoneDigits}`;
      if (/^\\s*(?:\\+|00)/.test(phone)) {
        const internationalDigits = phone.trim().startsWith('00') ? phoneDigits.replace(/^00/, '') : phoneDigits;
        contactLinks.whatsapp = `https://wa.me/${internationalDigits}?text=${encodeURIComponent(message)}`;
      }
    }
    if (validEmail) {
      contactLinks.email = `mailto:${email}?subject=${encodeURIComponent('Business inquiry via NJS')}&body=${encodeURIComponent(message)}`;
    }
    if (safeWebsite) contactLinks.website = safeWebsite;

    if (!['whatsapp', 'email', 'phone', 'website'].includes(contactMethod) || !contactLinks[contactMethod]) {
      return reply({ error: 'That contact method is not available in the public listing. Choose one of the available channels.' }, 400);
    }

    const { data, error } = await db
      .from('external_business_inquiries')
      .insert({
        user_id: user.id,
        business_name: businessName,
        source,
        source_listing_id: sourceListingId,
        industry: industry || null,
        location: location || null,
        website: safeWebsite || null,
        phone: phoneDigits || null,
        email: validEmail ? email : null,
        message,
        contact_method: contactMethod,
        status: 'prepared',
      })
      .select('id,business_name,source,source_listing_id,contact_method,status,message,created_at')
      .single();

    if (error || !data) {
      console.error('Global Connect inquiry creation failed:', error);
      return reply({ error: 'Could not save your inquiry. Please try again.' }, 500);
    }

    return reply({
      success: true,
      inquiry: data,
      contactLinks,
      handoffNotice: 'Your inquiry is saved in NJS. Opening an external contact channel does not confirm delivery or receipt.',
    }, 201);
  }

  const globalInquiryHandoff = path.match(/^\\/api\\/global-connect\\/inquiries\\/([^/]+)\\/handoff$/);
  if (globalInquiryHandoff && method === 'POST') {
    const { data, error } = await db
      .from('external_business_inquiries')
      .update({ status: 'handed_off', handed_off_at: new Date().toISOString() })
      .eq('id', globalInquiryHandoff[1])
      .eq('user_id', user.id)
      .eq('status', 'prepared')
      .select('id,status,handed_off_at')
      .maybeSingle();

    if (error) {
      console.error('Global Connect handoff update failed:', error);
      return reply({ error: 'Could not update inquiry status.' }, 500);
    }
    return reply({ success: true, inquiry: data });
  }

  if (path === '/api/notifications' && method === 'GET') {
    const { data, error } = await db
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return reply({ error: 'Could not load notifications' }, 500);
    }

    return reply({ notifications: data ?? [] });
  }

  if (path === '/api/notifications/mark-read' && method === 'POST') {
    let q = db
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', user.id);

    if (Array.isArray(body!.ids) && body!.ids.length) {
      q = q.in('id', body!.ids);
    } else if (body!.id) {
      q = q.eq('id', body!.id);
    }

    const { error } = await q;

    if (error) {
      return reply({ error: 'Could not update notifications' }, 500);
    }

    return reply({ success: true });
  }

  if (path === '/api/ai/site-assistant' && method === 'POST') {
    const message = String(body!.message ?? '').trim().slice(0, 2000);
    const history = Array.isArray(body!.history)
      ? body!.history.slice(-8).map((item: any) => ({
          role: item?.role === 'assistant' ? 'assistant' : 'user',
          content: String(item?.content ?? '').slice(0, 1200),
        })).filter((item: any) => item.content)
      : [];

    if (!message) return reply({ error: 'Type a message first.' }, 400);

    const siteGuide = [
      'NJS is a B2B business networking and discovery platform.',
      'Main areas and routes: Overview (/dashboard), Discover businesses (/discover), NJS AI Assistant (/ai-assistant), What I Need (/what-i-need), Opportunities (/opportunities), Connections (/connections), Messages (/messages), Saved Leads (/saved-leads), Notifications (/notifications), Profile (/profile), Settings (/settings), Billing (/billing), Help & Support (/contact), Pricing (/pricing).',
      'The free plan includes business profiles, directory search and filters, AI sourcing brief parsing, and direct messaging on connect.',
      'NJS Pro and Enterprise provide access to premium AI tools. Never claim a user has a paid plan or reveal private account, billing, or other users\' data.',
      'Give concise, practical instructions. When users ask where something is, name the relevant page and explain how to get there.',
      'Do not claim to perform account actions, payments, edits, or navigation. You may suggest the relevant NJS page.',
      'If a question is about a current account-specific issue, direct the user to Help & Support (/contact) or Settings (/settings).',
      'If you do not know a product detail, say so rather than inventing it.',
    ].join('\\n');

    try {
      const conversation = history.map((item: any) => `${item.role.toUpperCase()}: ${item.content}`).join('\\n');
      const answer = await ai(
        env,
        `You are NJS Assistant, the friendly in-app guide for the NJS platform. Answer FAQs, explain site features, and help people navigate NJS.\\n\\nOFFICIAL SITE GUIDE:\\n${siteGuide}\\n\\nRECENT CHAT:\\n${conversation}\\n\\nUSER: ${message}\\n\\nReply in clear plain text. Keep it helpful and concise. Never invent features or claim to take actions.`,
      );
      if (!answer) return reply({ error: 'NJS Assistant is temporarily unavailable.' }, 503);

      const lower = message.toLowerCase();
      const links: Array<{ label: string; path: string }> = [];
      const addLink = (label: string, path: string) => {
        if (!links.some((item) => item.path === path)) links.push({ label, path });
      };
      if (/pric|plan|subscription|upgrade|pro|enterprise|payment|billing/.test(lower)) addLink('View plans', '/pricing');
      if (/discover|find business|search business|directory|supplier|buyer/.test(lower)) addLink('Discover businesses', '/discover');
      if (/match|lead|outreach|ai tool|premium/.test(lower)) addLink('NJS AI tools', '/ai-assistant');
      if (/message|chat|inbox/.test(lower)) addLink('Messages', '/messages');
      if (/profile|business profile|edit business/.test(lower)) addLink('My profile', '/profile');
      if (/setting|password|account/.test(lower)) addLink('Settings', '/settings');
      if (/support|help|problem|issue|ticket/.test(lower)) addLink('Help & Support', '/contact');
      if (/opportunit|post a need|what i need/.test(lower)) addLink('Opportunities', '/opportunities');
      if (/connect|connection/.test(lower)) addLink('Connections', '/connections');

      return reply({ answer, links });
    } catch (error) {
      console.error('NJS Assistant failed:', error);
      return reply({ error: 'NJS Assistant is temporarily unavailable. Please try again.' }, 502);
    }
  }

  if (path === '/api/ai/parse-brief' && method === 'POST') {
    const prompt = String(body!.prompt ?? '').trim();

    if (!prompt) {
      return reply({ error: 'Prompt is required' }, 400);
    }

    try {
      const text = await ai(
        env,
        `Extract B2B sourcing fields from this request. Return only JSON with category,targetLocation,quantity,targetBudget,timeline,requirements,intentSummary. Do not invent details.\n${prompt}`,
      );

      return text
        ? reply({
            parsed: safeJson(text, {
              category: 'General B2B',
              targetLocation: 'Global',
              intentSummary: prompt.slice(0, 120),
            }),
          })
        : reply({ error: 'AI service is not configured' }, 503);
    } catch {
      return reply(
        { error: 'AI service is temporarily unavailable' },
        502,
      );
    }
  }

  if (path === '/api/ai/build-profile' && method === 'POST') {
    const description = String(body!.description ?? '').trim();

    if (!description) {
      return reply({ error: 'Description is required' }, 400);
    }

    try {
      const text = await ai(
        env,
        `Turn this factual business description into JSON fields businessSummary,industry,businessType,products,services,capabilities,offers,needs,targetCustomers,targetBusinessTypes,markets,keywords. Do not invent.\n${description}`,
      );

      return text
        ? reply({
            generated: safeJson(text, {
              businessSummary: description,
              industry: '',
              businessType: 'Service Provider',
              products: [],
              services: [],
              capabilities: [],
              offers: [],
              needs: [],
              targetCustomers: [],
              targetBusinessTypes: [],
              markets: [],
              keywords: [],
            }),
          })
        : reply({ error: 'AI service is not configured' }, 503);
    } catch {
      return reply(
        { error: 'AI service is temporarily unavailable' },
        502,
      );
    }
  }

  if (path === '/api/ai/improve-description' && method === 'POST') {
    const description = String(body!.description ?? '').trim();

    if (!description) {
      return reply({ error: 'Description is required' }, 400);
    }

    try {
      const improved = await ai(
        env,
        `Improve this B2B business description. Preserve facts; do not invent claims. Return only the improved text.\n${description}`,
      );

      return improved
        ? reply({ improved })
        : reply({ error: 'AI service is not configured' }, 503);
    } catch {
      return reply(
        { error: 'AI service is temporarily unavailable' },
        502,
      );
    }
  }

  if (path === '/api/ai/match' && method === 'POST') {
    const brief = String(body!.brief ?? body!.prompt ?? '').trim();

    if (!brief) {
      return reply({ error: 'Describe what you want to match before searching.' }, 400);
    }

    const { data: own } = await businessFor(db, user.id);
    const { data, error } = await db
      .from('business_profiles')
      .select('id, business_name, business_type, industry, country, city, website, business_description, products, services, capabilities, offers, needs, target_markets, is_verified')
      .eq('onboarding_completed', true)
      .neq('owner_id', user.id)
      .limit(60);

    if (error) {
      return reply({ error: 'Could not find matching businesses' }, 500);
    }

    const candidates = (data ?? []).map((business: any) => ({
      id: business.id,
      businessName: business.business_name,
      businessType: business.business_type,
      industry: business.industry,
      city: business.city,
      country: business.country,
      description: business.business_description,
      products: business.products ?? [],
      services: business.services ?? [],
      capabilities: business.capabilities ?? [],
      offers: business.offers ?? [],
      needs: business.needs ?? [],
      targetMarkets: business.target_markets ?? [],
      isVerified: business.is_verified === true,
    }));

    if (!candidates.length) {
      return reply({ matches: [], total: 0, ranking: 'none' });
    }

    const requesterContext = own ? {
      businessName: own.business_name,
      industry: own.industry,
      businessType: own.business_type,
      offers: own.offers ?? [],
      needs: own.needs ?? [],
      targetMarkets: own.target_markets ?? [],
    } : null;

    try {
      const preferences = await loadPreferences(db, user.id);
      const rigorInstruction = preferences.aiRigor === 'broad'
        ? 'Include credible adjacent-industry matches when capabilities or products fit; clearly explain the adjacency.'
        : preferences.aiRigor === 'strict'
          ? 'Apply strict evidence standards. Treat location and certification requirements as mandatory only when explicitly stated and supported by supplied profile data. Never infer certifications or compliance.'
          : 'Prioritize direct product/service and capability fit, with conservative industry and geography matching.';
      const signalInstruction = preferences.autoSignalExtraction
        ? 'Extract explicit location, quantity, and certification signals from the requirement and use them in scoring. Do not infer missing signals.'
        : 'Use only the explicit matching criteria in the requirement; do not perform additional automatic signal extraction.';

      const text = await ai(
        env,
        `You are the NJS B2B business matching analyst. Rank only the supplied registered businesses against the user's requirement. Consider product/service fit, capabilities, industry, geography, target markets, and buyer/supplier intent. Use conservative relevance scores from 0 to 100; do not reward missing information. Never invent facts, contact details, certifications, or verification. ${rigorInstruction} ${signalInstruction} Return ONLY valid JSON in this exact shape: {"matches":[{"id":"candidate id","score":0,"whyThisMatch":"brief evidence-based explanation","criteriaMatched":["evidence term"]}]}. Include only plausible matches with score >= 35, sort highest first, and return at most 20. Every id must exactly match a supplied candidate id.\n\nUSER REQUIREMENT:\n${brief}\n\nREQUESTER BUSINESS CONTEXT (may be null):\n${JSON.stringify(requesterContext)}\n\nREGISTERED NJS CANDIDATES:\n${JSON.stringify(candidates)}`
      );

      if (!text) {
        return reply({ error: 'AI matching is not configured. Add GEMINI_API_KEY to the Cloudflare Worker.' }, 503);
      }

      const parsed = safeJson(text, null);
      if (!parsed || !Array.isArray(parsed.matches)) {
        return reply({ error: 'The AI matching service returned an unreadable result. Please try again.' }, 502);
      }

      const byId = new Map((data ?? []).map((business: any) => [business.id, business]));
      const matches = parsed.matches
        .filter((item: any) => typeof item?.id === 'string' && byId.has(item.id))
        .map((item: any) => {
          const business = byId.get(item.id);
          return {
            candidateBusiness: mapPublicBusiness(business),
            score: Math.max(0, Math.min(100, Math.round(Number(item.score) || 0))),
            whyThisMatch: String(item.whyThisMatch ?? 'Review the business profile to assess fit.').slice(0, 500),
            criteriaMatched: Array.isArray(item.criteriaMatched)
              ? item.criteriaMatched.filter((value: any) => typeof value === 'string').slice(0, 6)
              : [],
          };
        })
        .filter((item: any) => item.score >= 35)
        .sort((a: any, b: any) => b.score - a.score)
        .slice(0, 20);

      return reply({ matches, total: matches.length, ranking: 'ai' });
    } catch (matchError) {
      console.error('AI business matching failed:', matchError);
      return reply({ error: 'AI matching is temporarily unavailable. Check the configured AI provider keys in Cloudflare and try again.' }, 502);
    }
  }

  if (path === '/api/ai/draft-outreach' && method === 'POST') {
    const recipient = body!.recipient ?? {};
    const goal = String(
      body!.goal ?? 'Introduce a business collaboration',
    );
    const tone = String(body!.tone ?? 'professional');

    const { data: profile } = await businessFor(db, user.id);

    const prompt = `Write a concise, factual B2B outreach message. Sender ${profile?.business_name ?? 'our business'}. Recipient ${recipient.name ?? 'Business contact'} at ${recipient.company ?? 'their company'}. Goal ${goal}. Tone ${tone}. Never invent specifics.`;

    try {
      const content = await ai(env, prompt);

      return content
        ? reply({ draft: content, content })
        : reply({ error: 'AI service is not configured' }, 503);
    } catch {
      return reply(
        { error: 'AI service is temporarily unavailable' },
        502,
      );
    }
  }

  if (path === '/api/outreach/drafts' && method === 'GET') {
    const { data, error } = await db
      .from('outreach_drafts')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false });

    if (error) {
      return reply({ error: 'Could not load outreach drafts' }, 500);
    }

    return reply({ drafts: data ?? [] });
  }

  if (path === '/api/outreach/save-draft' && method === 'POST') {
    const { data, error } = await db
      .from('outreach_drafts')
      .insert({
        user_id: user.id,
        lead_id: body!.leadId ?? null,
        lead_name: String(body!.leadName ?? 'Business contact'),
        goal: String(body!.goal ?? ''),
        tone: String(body!.tone ?? 'professional'),
        content: String(body!.content ?? ''),
        status: 'draft',
      })
      .select('*')
      .single();

    if (error) {
      return reply({ error: 'Could not save outreach draft' }, 500);
    }

    return reply({ success: true, draft: data }, 201);
  }

  if (path === '/api/outreach/send' && method === 'POST') {
    return reply(
      {
        error: 'No outbound email provider is configured. Your draft has not been sent.',
      },
      501,
    );
  }

  if (path === '/api/messages/conversations' && method === 'GET') {
    const { data, error } = await db
      .from('conversations')
      .select('*')
      .or(`user_a.eq.${user.id},user_b.eq.${user.id}`)
      .order('last_message_at', { ascending: false });

    if (error) {
      return reply({ error: 'Could not load conversations' }, 500);
    }

    return reply({ conversations: data ?? [] });
  }

  const messageMatch = path.match(/^\/api\/messages\/([^/]+)$/);

  if (messageMatch && method === 'GET') {
    const { data: conversation, error: conversationError } = await db
      .from('conversations')
      .select('*')
      .eq('id', messageMatch[1])
      .or(`user_a.eq.${user.id},user_b.eq.${user.id}`)
      .maybeSingle();

    if (conversationError || !conversation) {
      return reply({ error: 'Conversation not found' }, 404);
    }

    const { data, error } = await db
      .from('messages')
      .select('*')
      .eq('conversation_id', messageMatch[1])
      .order('created_at', { ascending: true });

    if (error) {
      return reply({ error: 'Could not load messages' }, 500);
    }

    return reply({ messages: data ?? [] });
  }

  if (path === '/api/messages/send' && method === 'POST') {
    const conversationId = String(body!.conversationId ?? '');
    const content = String(body!.content ?? '').trim();

    if (!conversationId || !content) {
      return reply(
        { error: 'Conversation and message are required' },
        400,
      );
    }

    const { data: conversation } = await db
      .from('conversations')
      .select('*')
      .eq('id', conversationId)
      .or(`user_a.eq.${user.id},user_b.eq.${user.id}`)
      .maybeSingle();

    if (!conversation) {
      return reply({ error: 'Conversation not found' }, 404);
    }

    const { data, error } = await db
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_id: user.id,
        content,
      })
      .select('*')
      .single();

    if (error) {
      return reply({ error: 'Could not send message' }, 500);
    }

    await db
      .from('conversations')
      .update({ last_message_at: new Date().toISOString() })
      .eq('id', conversationId);

    return reply({ success: true, message: data }, 201);
  }

  return null;
}
