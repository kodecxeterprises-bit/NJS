import React, { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { BusinessProfile } from '../types';

interface AiAssistantPageProps {
  onNavigate: (path: string, state?: any) => void;
  initialBrief?: string;
}

type ToolId = 'sourcing' | 'matching' | 'profile' | 'leads' | 'outreach';
interface MatchItem {
  candidateBusiness: any;
  score: number;
  whyThisMatch: string;
  criteriaMatched: string[];
}
interface LeadItem {
  id: string;
  businessName: string;
  website?: string;
  industry?: string;
  city?: string;
  country?: string;
  source: 'njs' | 'openstreetmap' | 'wikidata' | 'overture';
  sourceLabel?: string;
  address?: string;
  phone?: string;
  email?: string;
  mapsUrl?: string;
  url?: string;
  snippet?: string;
  rating?: number;
  reviewCount?: number;
  isVerified?: boolean;
}

let overtureManifestPromise: Promise<any> | null = null;
const overtureShardPromises = new Map<string, Promise<any>>();

const countryAliases: Record<string, string[]> = {
  US: ['usa', 'u.s.', 'u.s.a.'], GB: ['uk', 'u.k.', 'britain', 'great britain'],
  AE: ['uae', 'u.a.e.'], KR: ['south korea'], KP: ['north korea'],
  CZ: ['czech republic'], TR: ['turkiye'], RU: ['russia'],
  VN: ['vietnam'], BO: ['bolivia'], TZ: ['tanzania'], CD: ['dr congo', 'drc'],
  CG: ['republic of the congo'], CI: ['ivory coast'], MM: ['burma'],
};

async function getOvertureManifest(): Promise<any> {
  if (!overtureManifestPromise) {
    overtureManifestPromise = fetch('/data/overture-index.json', {
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    }).then(async (response) => {
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok) throw new Error(`Overture global manifest request failed (HTTP ${response.status}). Run the global Overture refresh workflow and confirm the latest NJS deployment.`);
      if (!contentType.toLowerCase().includes('application/json')) {
        const preview = (await response.text()).slice(0, 120).replace(/\s+/g, ' ');
        throw new Error(`The Overture manifest returned ${contentType || 'an unknown content type'} instead of JSON: ${preview}`);
      }
      const manifest = await response.json();
      if (!manifest || !Array.isArray(manifest.countries)) throw new Error('The Overture global manifest is not in the expected format.');
      return manifest;
    }).catch((error) => {
      overtureManifestPromise = null;
      throw error;
    });
  }
  return overtureManifestPromise;
}

function resolveOvertureCountry(location: string, countries: any[]): { code: string; name: string } {
  const normalized = location.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!normalized) throw new Error('Enter a location with a country name, for example “Tokyo, Japan” or “Asaba, Nigeria”.');
  const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
  const match = countries.map((country) => {
    const code = String(country.code || '').toUpperCase();
    const name = displayNames.of(code) || code;
    const candidates = [name, code, ...(countryAliases[code] || [])]
      .map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
      .filter(Boolean);
    return { code, name, candidates };
  }).filter((country) => country.code.length === 2)
    .find((country) => country.candidates.some((candidate) => ` ${normalized} `.includes(` ${candidate} `)));
  if (!match) throw new Error('Include the country in Location so NJS can select the correct global Overture shard, e.g. “Lagos, Nigeria” or “Berlin, Germany”.');
  return { code: match.code, name: match.name };
}

async function searchOverturePlaces(query: string, location: string): Promise<LeadItem[]> {
  const manifest = await getOvertureManifest();
  const country = resolveOvertureCountry(location, manifest.countries);
  const shardInfo = manifest.countries.find((item: any) => item.code === country.code);
  if (!shardInfo) throw new Error(`Overture currently has no indexed shard for ${country.name}. Try another discovery source or a nearby country.`);
  if (!overtureShardPromises.has(country.code)) {
    const shardPromise = fetch(`/data/${shardInfo.file}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
    }).then(async (response) => {
      const contentType = response.headers.get('content-type') || '';
      if (!response.ok) throw new Error(`Overture ${country.name} shard request failed (HTTP ${response.status}). Refresh the global Overture index.`);
      if (!contentType.toLowerCase().includes('application/json')) {
        const preview = (await response.text()).slice(0, 120).replace(/\s+/g, ' ');
        throw new Error(`The Overture ${country.name} shard returned ${contentType || 'an unknown content type'} instead of JSON: ${preview}`);
      }
      const index = await response.json();
      if (!index || index.country !== country.code || !Array.isArray(index.records)) throw new Error(`The Overture ${country.name} shard is not in the expected format.`);
      return index;
    }).catch((error) => {
      overtureShardPromises.delete(country.code);
      throw error;
    });
    overtureShardPromises.set(country.code, shardPromise);
  }
  const index = await overtureShardPromises.get(country.code)!;
  const terms = query.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 2);
  const normalizedLocation = location.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const countryLocationTokens = [country.name, ...(countryAliases[country.code] || [])]
    .flatMap((value) => value.toLowerCase().split(/[^a-z0-9]+/))
    .filter(Boolean);
  const locationTerms = normalizedLocation.split(/\s+/)
    .filter((term) => term.length > 2 && !countryLocationTokens.includes(term));
  const matches = index.records.map((place: any) => {
    const haystack = [place.name, place.category, place.address, place.city, place.region].filter(Boolean).join(' ').toLowerCase();
    const score = terms.filter((term) => haystack.includes(term)).length;
    const locationMatch = !locationTerms.length || locationTerms.some((term) => haystack.includes(term));
    return { place, score, locationMatch };
  }).filter((item: any) => item.score > 0 && item.locationMatch)
    .sort((a: any, b: any) => b.score - a.score || (b.place.confidence ?? 0) - (a.place.confidence ?? 0))
    .slice(0, 30);
  return matches.map(({ place }: any) => ({
    id: `overture:${country.code}:${place.id}`,
    businessName: place.name,
    industry: place.category || undefined,
    country: country.name,
    city: place.city || place.region || undefined,
    address: place.address || undefined,
    website: place.website || undefined,
    phone: place.phone || undefined,
    email: place.email || undefined,
    source: 'overture' as const,
    sourceLabel: `Overture Maps · ${country.name}`,
    url: 'https://explore.overturemaps.org/',
    snippet: 'Public places dataset · verify current business details independently.',
  }));
}

const tools: { id: ToolId; label: string; description: string; icon: string }[] = [
  { id: 'sourcing', label: 'Sourcing brief', description: 'Turn a plain-language requirement into structured sourcing details.', icon: 'search' },
  { id: 'matching', label: 'Business matching', description: 'Use AI to rank real NJS businesses against your requirement.', icon: 'hub' },
  { id: 'profile', label: 'Profile builder', description: 'Extract profile information from your own business description.', icon: 'business' },
  { id: 'leads', label: 'Lead discovery', description: 'Find relevant businesses already registered on NJS.', icon: 'groups' },
  { id: 'outreach', label: 'Outreach studio', description: 'Draft and save personalized B2B messages.', icon: 'mail' },
];

const panel = 'rounded-2xl border border-outline-variant/40 bg-surface-container-lowest p-5 sm:p-6 shadow-xs';
const inputClass = 'w-full rounded-xl border border-outline-variant bg-surface px-3.5 py-3 text-sm text-on-surface outline-none focus:border-primary';
const primaryButton = 'inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-on-primary shadow-xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = 'inline-flex items-center justify-center gap-2 rounded-xl border border-outline-variant bg-surface-container-high px-4 py-2.5 text-sm font-semibold text-on-surface transition hover:bg-surface-container-highest disabled:opacity-50';

export const AiAssistantPage: React.FC<AiAssistantPageProps> = ({ onNavigate, initialBrief = '' }) => {
  const { apiFetch, businessProfile, updateBusinessProfile } = useAuth();
  const [activeTool, setActiveTool] = useState<ToolId>('sourcing');
  const [brief, setBrief] = useState(initialBrief);
  const [parsed, setParsed] = useState<any>(null);
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [profileDescription, setProfileDescription] = useState(businessProfile?.businessDescription ?? '');
  const [generatedProfile, setGeneratedProfile] = useState<any>(null);
  const [improvedDescription, setImprovedDescription] = useState('');
  const [leadQuery, setLeadQuery] = useState('');
  const [leadIndustry, setLeadIndustry] = useState('');
  const [leadLocation, setLeadLocation] = useState('');
  const [leadSource, setLeadSource] = useState<'all' | 'njs' | 'openstreetmap' | 'wikidata' | 'overture'>('all');
  const [leadDiscoveryMeta, setLeadDiscoveryMeta] = useState<any>(null);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [selectedLead, setSelectedLead] = useState<LeadItem | null>(null);
  const [outreachGoal, setOutreachGoal] = useState('Introduce our business and explore a partnership');
  const [outreachTone, setOutreachTone] = useState('Professional and direct');
  const [outreachDraft, setOutreachDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [externalLead, setExternalLead] = useState<LeadItem | null>(null);
  const [externalMessage, setExternalMessage] = useState('');
  const [externalContactMethod, setExternalContactMethod] = useState<'whatsapp' | 'email' | 'phone' | 'website'>('whatsapp');
  const [externalInquiryResult, setExternalInquiryResult] = useState<any>(null);
  const [inquiryHistory, setInquiryHistory] = useState<any[]>([]);

  const currentTool = useMemo(() => tools.find((tool) => tool.id === activeTool)!, [activeTool]);
  const clearMessages = () => { setNotice(''); setError(''); };
  const run = async (task: () => Promise<void>) => {
    clearMessages();
    setBusy(true);
    try { await task(); }
    catch (err: any) { setError(err?.message || 'The request could not be completed. Please try again.'); }
    finally { setBusy(false); }
  };

  const parseBrief = () => run(async () => {
    if (!brief.trim()) throw new Error('Describe what your business needs first.');
    const result = await apiFetch('/api/ai/parse-brief', { method: 'POST', body: JSON.stringify({ prompt: brief.trim() }) });
    setParsed(result.parsed ?? null);
    setNotice('Your sourcing brief has been structured. Review the extracted details below.');
  });

  const findMatches = () => run(async () => {
    if (!brief.trim()) throw new Error('Enter a sourcing requirement before matching.');
    const result = await apiFetch('/api/ai/match', { method: 'POST', body: JSON.stringify({ brief: brief.trim() }) });
    setMatches(result.matches ?? []);
    setNotice(`${result.total ?? result.matches?.length ?? 0} NJS business matches returned.`);
  });

  const buildProfile = () => run(async () => {
    if (!profileDescription.trim()) throw new Error('Describe your business in your own words first.');
    const result = await apiFetch('/api/ai/build-profile', { method: 'POST', body: JSON.stringify({ description: profileDescription.trim() }) });
    setGeneratedProfile(result.generated ?? null);
    setNotice('Profile suggestions are ready. Review them before applying anything to your profile.');
  });

  const polishDescription = () => run(async () => {
    if (!profileDescription.trim()) throw new Error('Enter a business description first.');
    const result = await apiFetch('/api/ai/improve-description', { method: 'POST', body: JSON.stringify({ description: profileDescription.trim() }) });
    setImprovedDescription(result.improved ?? '');
    setNotice('A polished version is ready. Review it before using it.');
  });

  const applyGeneratedProfile = () => run(async () => {
    if (!generatedProfile) throw new Error('Generate a profile draft first.');
    const existing = businessProfile as BusinessProfile | null;
    const products = (generatedProfile.products ?? []).map((name: string, index: number) => ({ id: `ai_product_${index}`, name }));
    const services = (generatedProfile.services ?? []).map((name: string, index: number) => ({ id: `ai_service_${index}`, name }));
    const offers = (generatedProfile.offers ?? []).map((title: string, index: number) => ({ id: `ai_offer_${index}`, title, category: generatedProfile.industry || 'B2B' }));
    const needs = (generatedProfile.needs ?? []).map((title: string, index: number) => ({ id: `ai_need_${index}`, title, category: 'Procurement', details: '', budget: '', urgency: 'flexible' as const }));
    const saved = await updateBusinessProfile({
      businessDescription: generatedProfile.businessSummary || existing?.businessDescription || '',
      industry: generatedProfile.industry || existing?.industry || '',
      businessType: generatedProfile.businessType || existing?.businessType || 'Service Provider',
      products: products.length ? products : existing?.products ?? [],
      services: services.length ? services : existing?.services ?? [],
      capabilities: generatedProfile.capabilities ?? existing?.capabilities ?? [],
      offers: offers.length ? offers : existing?.offers ?? [],
      needs: needs.length ? needs : existing?.needs ?? [],
      targetCustomers: generatedProfile.targetCustomers ?? existing?.targetCustomers ?? [],
      targetMarkets: generatedProfile.markets ?? existing?.targetMarkets ?? [],
      businessKeywords: generatedProfile.keywords ?? existing?.businessKeywords ?? [],
    });
    if (!saved.success) throw new Error(saved.error || 'Could not apply the generated profile.');
    setNotice('Your business profile has been updated with the reviewed AI suggestions.');
  });

  const discoverLeads = () => run(async () => {
    if (!leadQuery.trim() && !leadIndustry.trim()) throw new Error('Enter a search phrase or industry.');
    const result = await apiFetch('/api/leads/generate', {
      method: 'POST',
      body: JSON.stringify({ query: leadQuery, industry: leadIndustry, location: leadLocation, source: leadSource, count: 30 }),
    });
    const found: LeadItem[] = (result.leads ?? []).map((lead: any) => ({
      id: lead.id,
      businessName: lead.businessName,
      website: lead.website,
      industry: lead.industry,
      city: lead.city,
      country: lead.country,
      source: lead.source,
      sourceLabel: lead.sourceLabel,
      address: lead.address,
      phone: lead.phone,
      email: lead.email,
      mapsUrl: lead.mapsUrl,
      url: lead.url,
      snippet: lead.snippet,
      rating: lead.rating,
      reviewCount: lead.reviewCount,
      isVerified: lead.isVerified,
    }));
    if (leadSource === 'all' || leadSource === 'overture') {
      try {
        const overture = await searchOverturePlaces(
          [leadQuery, leadIndustry].filter(Boolean).join(' '),
          leadLocation,
        );
        const existing = new Set(found.map((lead) => lead.businessName.toLowerCase().replace(/[^a-z0-9]/g, '')));
        found.push(...overture.filter((lead) => {
          const key = lead.businessName.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!key || existing.has(key)) return false;
          existing.add(key);
          return true;
        }));
        result.providers = {
          ...(result.providers ?? {}),
          overture: { configured: true, searched: true, count: overture.length },
        };
      } catch (error: any) {
        result.warnings = [...(result.warnings ?? []), error?.message || 'Overture Nigeria search failed.'];
      }
    }
    setLeads(found);
    void apiFetch('/api/global-connect/inquiries').then((history) => setInquiryHistory(history.inquiries ?? [])).catch(() => {});
    setLeadDiscoveryMeta({ providers: result.providers ?? {}, warnings: result.warnings ?? [] });
    const njsResults = found.filter((lead) => lead.source === 'njs');
    setSelectedLead(njsResults[0] ?? null);
    setNotice(found.length
      ? `${found.length} businesses discovered across the selected sources. Each result is labelled with its origin.`
      : 'No businesses were returned. Check the selected sources, API configuration, or try a broader search.');
  });

  const draftOutreach = () => run(async () => {
    if (!selectedLead) throw new Error('Select a business from Lead Discovery first.');
    const result = await apiFetch('/api/ai/draft-outreach', {
      method: 'POST',
      body: JSON.stringify({
        recipient: { name: 'Business contact', company: selectedLead.businessName, industry: selectedLead.industry, location: [selectedLead.city, selectedLead.country].filter(Boolean).join(', ') },
        goal: outreachGoal,
        tone: outreachTone,
      }),
    });
    setOutreachDraft(result.draft ?? result.content ?? '');
    setNotice('Outreach draft generated. Review and edit it before saving.');
  });

  const saveOutreach = () => run(async () => {
    if (!outreachDraft.trim()) throw new Error('Generate or write an outreach message first.');
    await apiFetch('/api/outreach/save-draft', {
      method: 'POST',
      body: JSON.stringify({ leadName: selectedLead?.businessName || 'Business contact', leadId: selectedLead?.id, goal: outreachGoal, tone: outreachTone, content: outreachDraft }),
    });
    setNotice('Outreach draft saved. It has not been sent.');
  });

  const openExternalContact = (lead: LeadItem) => {
    setExternalLead(lead);
    setExternalMessage(`Hello ${lead.businessName}, I discovered your business through NJS and would like to learn more about your products or services. Could you please share your current information and how we can work together?`);
    setExternalContactMethod(lead.phone && /^\s*(?:\+|00)/.test(lead.phone) ? 'whatsapp' : lead.phone ? 'phone' : lead.email ? 'email' : 'website');
    setExternalInquiryResult(null);
    void apiFetch('/api/global-connect/inquiries').then((result) => setInquiryHistory(result.inquiries ?? [])).catch(() => {});
  };

  const prepareExternalInquiry = () => run(async () => {
    if (!externalLead || externalLead.source === 'njs') throw new Error('Choose an external business listing first.');
    if (!externalMessage.trim()) throw new Error('Write a message before preparing your inquiry.');
    const result = await apiFetch('/api/global-connect/inquiries', {
      method: 'POST',
      body: JSON.stringify({
        businessName: externalLead.businessName,
        source: externalLead.source,
        sourceListingId: externalLead.id,
        industry: externalLead.industry,
        location: [externalLead.city, externalLead.country, externalLead.address].filter(Boolean).join(', '),
        phone: externalLead.phone,
        email: externalLead.email,
        website: externalLead.website,
        contactMethod: externalContactMethod,
        message: externalMessage.trim(),
      }),
    });
    setExternalInquiryResult(result);
    setInquiryHistory((current) => [result.inquiry, ...current.filter((item) => item.id !== result.inquiry.id)].slice(0, 50));
    setNotice('Inquiry saved in NJS. Choose the contact button below to open the business\'s public channel. NJS cannot confirm delivery or receipt.');
  });

  const markExternalHandoff = (inquiryId: string) => {
    void apiFetch(`/api/global-connect/inquiries/${inquiryId}/handoff`, { method: 'POST' })
      .then((result) => {
        if (result.inquiry) setInquiryHistory((current) => current.map((item) => item.id === inquiryId ? { ...item, ...result.inquiry } : item));
      })
      .catch((err: any) => console.warn('Could not update Global Connect handoff status:', err));
  };

  const sendNjsConnectionRequest = (lead: LeadItem) => run(async () => {
    await apiFetch('/api/connections/request', {
      method: 'POST',
      body: JSON.stringify({ targetBusinessId: lead.id, message: `Hello ${lead.businessName}, I discovered your business through NJS Global Search and would like to connect.` }),
    });
    setNotice(`Connection request sent to ${lead.businessName}. Once accepted, you can continue the conversation in NJS Messages.`);
  });

  const applyParsedBriefToMatches = () => {
    if (parsed?.intentSummary) setBrief(parsed.intentSummary);
    setActiveTool('matching');
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary-container via-surface-container-high to-surface-container-low p-6 sm:p-8">
        <div className="pointer-events-none absolute -right-12 -top-16 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div className="max-w-3xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-surface/70 px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary">
              <span className="material-symbols-outlined text-base">auto_awesome</span> NJS Intelligence
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-on-surface sm:text-4xl">NJS AI Assistant</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-on-surface-variant sm:text-base">One workspace for sourcing, business matching, profile building, lead discovery, and outreach. AI works with your actual NJS account and directory data.</p>
          </div>
          <button onClick={() => onNavigate('profile')} className={secondaryButton}> <span className="material-symbols-outlined text-lg">business</span> My business profile</button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {tools.map((tool) => (
          <button key={tool.id} onClick={() => { setActiveTool(tool.id); clearMessages(); }} className={`rounded-2xl border p-4 text-left transition ${activeTool === tool.id ? 'border-primary bg-primary-container/50 shadow-xs' : 'border-outline-variant/40 bg-surface-container-lowest hover:border-primary/50'}`}>
            <span className={`material-symbols-outlined mb-3 flex h-9 w-9 items-center justify-center rounded-xl ${activeTool === tool.id ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-primary'}`}>{tool.icon}</span>
            <span className="block text-sm font-bold text-on-surface">{tool.label}</span>
            <span className="mt-1 block text-xs leading-relaxed text-on-surface-variant">{tool.description}</span>
          </button>
        ))}
      </div>

      {notice && <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-on-surface">{notice}</div>}
      {error && <div className="rounded-xl border border-error/30 bg-error-container/40 px-4 py-3 text-sm text-error">{error}</div>}

      <section className={panel}>
        <div className="mb-5 flex flex-col gap-2 border-b border-outline-variant/30 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div><p className="text-xs font-bold uppercase tracking-widest text-primary">Workspace / {currentTool.label}</p><h2 className="mt-1 text-xl font-bold text-on-surface">{currentTool.label}</h2><p className="mt-1 text-sm text-on-surface-variant">{currentTool.description}</p></div>
          {busy && <span className="inline-flex items-center gap-2 text-xs font-semibold text-primary"><span className="material-symbols-outlined animate-spin">progress_activity</span> Working…</span>}
        </div>

        {activeTool === 'sourcing' && <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
          <div className="space-y-3"><label className="text-sm font-semibold text-on-surface">Describe what you need</label><textarea className={`${inputClass} min-h-48 resize-y`} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Example: We need 2,000 food-grade packaging cartons delivered to Lagos within six weeks. Suppliers should support custom printing and provide material safety documentation." /><button className={primaryButton} disabled={busy || !brief.trim()} onClick={parseBrief}><span className="material-symbols-outlined">auto_awesome</span> Structure my brief</button></div>
          <div className="rounded-2xl bg-surface-container-low p-4 sm:p-5"><h3 className="font-bold text-on-surface">Extracted sourcing details</h3>{parsed ? <div className="mt-4 grid gap-3 sm:grid-cols-2">{[['Category', parsed.category], ['Location', parsed.targetLocation], ['Quantity', parsed.quantity], ['Budget', parsed.targetBudget], ['Timeline', parsed.timeline], ['Requirements', parsed.requirements]].map(([label, value]) => <div key={label} className="rounded-xl bg-surface-container-lowest p-3"><p className="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">{label}</p><p className="mt-1 text-sm text-on-surface">{value || 'Not specified'}</p></div>)}<div className="sm:col-span-2 rounded-xl bg-surface-container-lowest p-3"><p className="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">Summary</p><p className="mt-1 text-sm text-on-surface">{parsed.intentSummary}</p></div></div> : <p className="mt-3 text-sm leading-relaxed text-on-surface-variant">Your extracted category, quantity, budget, timeline, location, and requirements will appear here. AI will not invent details you did not provide.</p>}{parsed && <button onClick={applyParsedBriefToMatches} className={`${secondaryButton} mt-4 w-full`}>Find matching NJS businesses <span className="material-symbols-outlined">arrow_forward</span></button>}</div>
        </div>}

        {activeTool === 'matching' && <div className="space-y-5"><div className="grid gap-3 lg:grid-cols-[1fr_auto]"><textarea className={`${inputClass} min-h-28`} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Describe the supplier, buyer, partner, product, or capability you want to find…"/><button className={primaryButton} disabled={busy || !brief.trim()} onClick={findMatches}><span className="material-symbols-outlined">psychology</span> AI match businesses</button></div><p className="text-xs text-on-surface-variant">Matches are ranked by AI using real, completed NJS business profiles. Scores are relevance estimates, not guarantees or verification claims.</p>{matches.length > 0 ? <div className="grid gap-3 md:grid-cols-2">{matches.map((match) => { const b = match.candidateBusiness; return <article key={b.id} className="rounded-2xl border border-outline-variant/40 p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-bold text-on-surface">{b.businessName}</h3><p className="mt-1 text-xs text-on-surface-variant">{[b.businessType, b.industry, b.city, b.country].filter(Boolean).join(' · ')}</p></div><span className="rounded-lg bg-primary-container px-2.5 py-1 text-sm font-bold text-on-primary-container">{match.score}% fit</span></div><p className="mt-3 text-sm text-on-surface-variant">{match.whyThisMatch}</p>{match.criteriaMatched?.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{match.criteriaMatched.map((tag) => <span key={tag} className="rounded-full bg-surface-container-high px-2.5 py-1 text-[11px] text-on-surface-variant">{tag}</span>)}</div>}<button className={`${secondaryButton} mt-4 w-full`} onClick={() => onNavigate('discover', { businessId: b.id })}>View in Discover <span className="material-symbols-outlined text-base">arrow_outward</span></button></article>; })}</div> : <div className="rounded-xl bg-surface-container-low p-5 text-sm text-on-surface-variant">No results yet. Describe your requirement and run AI matching to rank businesses in the NJS directory.</div>}</div>}

        {activeTool === 'profile' && <div className="grid gap-5 lg:grid-cols-[1fr_.9fr]"><div className="space-y-3"><label className="text-sm font-semibold text-on-surface">Tell us about your business</label><textarea className={`${inputClass} min-h-52 resize-y`} value={profileDescription} onChange={(e) => setProfileDescription(e.target.value)} placeholder="Write what your company does, products and services, capabilities, target customers, markets, and current needs…"/><div className="flex flex-wrap gap-2"><button className={primaryButton} disabled={busy || !profileDescription.trim()} onClick={buildProfile}><span className="material-symbols-outlined">auto_awesome</span> Build profile draft</button><button className={secondaryButton} disabled={busy || !profileDescription.trim()} onClick={polishDescription}><span className="material-symbols-outlined">edit_note</span> Polish description</button></div>{improvedDescription && <div className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3"><p className="text-xs font-bold uppercase tracking-wide text-on-surface-variant">Polished version</p><p className="mt-2 whitespace-pre-wrap text-sm text-on-surface">{improvedDescription}</p><button className={`${secondaryButton} mt-3`} onClick={() => { setProfileDescription(improvedDescription); setImprovedDescription(''); }}>Use this version</button></div>}<p className="text-xs text-on-surface-variant">Suggestions are based only on the description you provide. Nothing is saved until you review and apply it.</p></div><div className="rounded-2xl bg-surface-container-low p-4 sm:p-5"><h3 className="font-bold text-on-surface">Profile draft</h3>{generatedProfile ? <div className="mt-3 space-y-3 text-sm">{[['Business summary', generatedProfile.businessSummary], ['Industry', generatedProfile.industry], ['Business type', generatedProfile.businessType], ['Products', generatedProfile.products], ['Services', generatedProfile.services], ['Capabilities', generatedProfile.capabilities], ['Offers', generatedProfile.offers], ['Needs', generatedProfile.needs], ['Target customers', generatedProfile.targetCustomers], ['Markets', generatedProfile.markets], ['Keywords', generatedProfile.keywords]].map(([label, value]: any) => <div key={label}><p className="text-[11px] font-bold uppercase tracking-wide text-on-surface-variant">{label}</p><p className="mt-0.5 text-on-surface">{Array.isArray(value) ? value.join(', ') || 'Not identified' : value || 'Not identified'}</p></div>)}<button className={`${primaryButton} mt-2 w-full`} onClick={applyGeneratedProfile} disabled={busy}>Review and apply to my profile</button></div> : <p className="mt-3 text-sm text-on-surface-variant">Your generated profile draft will appear here for review.</p>}</div></div>}

        {activeTool === 'leads' && <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div className="md:col-span-2 xl:col-span-4"><label className="mb-1.5 block text-sm font-semibold text-on-surface">What kind of business are you looking for?</label><input className={inputClass} value={leadQuery} onChange={(e) => setLeadQuery(e.target.value)} placeholder="e.g. wholesale food packaging suppliers"/></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-on-surface-variant">Industry</label><input className={inputClass} value={leadIndustry} onChange={(e) => setLeadIndustry(e.target.value)} placeholder="Packaging"/></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-on-surface-variant">Location</label><input className={inputClass} value={leadLocation} onChange={(e) => setLeadLocation(e.target.value)} placeholder="Lagos, Nigeria"/></div>
            <div><label className="mb-1.5 block text-xs font-semibold text-on-surface-variant">Discovery sources</label><select className={inputClass} value={leadSource} onChange={(e) => setLeadSource(e.target.value as typeof leadSource)}><option value="all">All sources</option><option value="njs">NJS Community only</option><option value="openstreetmap">OpenStreetMap only</option><option value="wikidata">Wikidata only</option><option value="overture">Overture Maps only (Global)</option></select></div>
            <div className="flex items-end"><button className={`${primaryButton} w-full`} disabled={busy || (!leadQuery.trim() && !leadIndustry.trim())} onClick={discoverLeads}><span className="material-symbols-outlined">travel_explore</span> Search businesses</button></div>
          </div>
          <div className="rounded-xl border border-outline-variant/30 bg-surface-container-low p-3 text-xs leading-relaxed text-on-surface-variant">NJS searches its registered businesses, OpenStreetMap, Wikidata, and the global Overture Maps Places index. Include a country in Location so NJS can load the matching country shard. Every listing is labelled by its source. External listings are not NJS members or NJS-verified businesses. Overture is a public places dataset; records can be incomplete, duplicated, or outdated and should be independently verified.</div>
          {leadDiscoveryMeta?.warnings?.length > 0 && <div className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-3 text-xs leading-relaxed text-on-surface-variant"><strong>Some sources need attention:</strong><ul className="mt-1 list-disc pl-5">{leadDiscoveryMeta.warnings.map((warning: string, index: number) => <li key={index}>{warning}</li>)}</ul></div>}
          {externalLead && <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-wider text-primary">NJS Global Connect</p><h3 className="mt-1 font-bold text-on-surface">Contact {externalLead.businessName}</h3><p className="mt-1 text-xs text-on-surface-variant">External listing · {externalLead.sourceLabel || externalLead.source}</p></div><button className="text-xs font-semibold text-on-surface-variant hover:text-on-surface" onClick={() => { setExternalLead(null); setExternalInquiryResult(null); }}>Close</button></div>
            <p className="text-xs leading-relaxed text-on-surface-variant">NJS saves your inquiry and opens a public contact channel supplied by the listing. The message is not delivered through NJS, and opening a channel does not confirm delivery.</p>
            <label className="block text-sm font-semibold text-on-surface">Your inquiry<textarea className={`${inputClass} mt-1.5 min-h-32 resize-y`} value={externalMessage} onChange={(event) => setExternalMessage(event.target.value)} maxLength={5000} /></label>
            <div className="flex flex-wrap items-end gap-3"><label className="min-w-48 flex-1 text-xs font-semibold text-on-surface-variant">Contact channel<select className={`${inputClass} mt-1`} value={externalContactMethod} onChange={(event) => setExternalContactMethod(event.target.value as typeof externalContactMethod)}>
              {externalLead.phone && <option value="phone">Phone call</option>}{externalLead.phone && /^\s*(?:\+|00)/.test(externalLead.phone) && <option value="whatsapp">WhatsApp</option>}
              {externalLead.email && <option value="email">Email</option>}
              {externalLead.website && <option value="website">Business website</option>}
            </select></label><button className={primaryButton} disabled={busy || externalMessage.trim().length < 10} onClick={prepareExternalInquiry}>Prepare inquiry</button></div>
            {externalInquiryResult?.contactLinks?.[externalContactMethod] && <div className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-3 space-y-2"><p className="text-sm font-semibold text-on-surface">Your inquiry is saved and ready</p><p className="text-xs text-on-surface-variant">{externalInquiryResult.handoffNotice}</p><a href={externalInquiryResult.contactLinks[externalContactMethod]} target={externalContactMethod === 'phone' ? undefined : '_blank'} rel="noreferrer" onClick={() => markExternalHandoff(externalInquiryResult.inquiry.id)} className={primaryButton}>Open {externalContactMethod === 'whatsapp' ? 'WhatsApp' : externalContactMethod === 'email' ? 'email app' : externalContactMethod === 'phone' ? 'phone dialer' : 'business website'} <span className="material-symbols-outlined">open_in_new</span></a></div>}
          </div>}
          {inquiryHistory.length > 0 && <div className="rounded-2xl border border-outline-variant/30 bg-surface-container-low p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-bold text-on-surface">Your Global Connect activity</h3><button className="text-xs font-semibold text-primary" onClick={() => void apiFetch('/api/global-connect/inquiries').then((result) => setInquiryHistory(result.inquiries ?? [])).catch((err: any) => setError(err.message))}>Refresh</button></div><div className="mt-3 space-y-2">{inquiryHistory.slice(0, 5).map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-container-lowest p-3"><div><p className="text-sm font-semibold text-on-surface">{item.business_name}</p><p className="text-[11px] text-on-surface-variant">{item.source} · {new Date(item.created_at).toLocaleDateString()}</p></div><span className="rounded-full bg-surface-container-high px-2.5 py-1 text-[10px] font-bold uppercase text-on-surface-variant">{item.status === 'handed_off' ? 'Channel opened' : item.status}</span></div>)}</div></div>}
          {leads.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{leads.map((lead) => <article key={lead.id} className="rounded-xl border border-outline-variant/40 bg-surface-container-lowest p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-bold text-on-surface">{lead.businessName}</h3><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${lead.source === 'njs' ? 'bg-primary/10 text-primary' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}>{lead.sourceLabel || 'External source'}</span></div>
            <p className="mt-1 text-xs text-on-surface-variant">{[lead.industry, lead.city, lead.country, lead.address].filter(Boolean).join(' · ')}</p>
            {lead.phone && <p className="mt-2 text-xs text-on-surface-variant">Phone: {lead.phone}</p>}
            {typeof lead.rating === 'number' && <p className="mt-2 text-xs text-on-surface-variant">Rating: {lead.rating.toFixed(1)}{lead.reviewCount ? ` · ${lead.reviewCount} reviews` : ''}</p>}
            {lead.snippet && <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">{lead.snippet}</p>}
            <div className="mt-3 flex flex-wrap gap-3 text-xs font-semibold">
              {lead.source === 'njs' ? <><button onClick={() => sendNjsConnectionRequest(lead)} className="text-primary hover:underline">Connect on NJS</button><button onClick={() => { setSelectedLead(lead); setActiveTool('outreach'); }} className="text-primary hover:underline">Draft outreach</button></> : <><button onClick={() => openExternalContact(lead)} disabled={!lead.phone && !lead.email && !lead.website} className="text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-40">Contact via Global Connect</button>
                {lead.mapsUrl && <a href={lead.mapsUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">Open in OpenStreetMap ↗</a>}
                {lead.url && <a href={lead.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">View original listing ↗</a>}
                {lead.website && lead.source === 'openstreetmap' && <a href={lead.website} target="_blank" rel="noreferrer" className="text-primary hover:underline">Business website ↗</a>}
              </>}
            </div>
          </article>)}</div>}
          {leadDiscoveryMeta?.providers && <p className="text-[11px] text-on-surface-variant">Sources searched: {Object.entries(leadDiscoveryMeta.providers).filter(([, value]: any) => value.searched).map(([key, value]: any) => `${key === 'njs' ? 'NJS' : key === 'openstreetmap' ? 'OpenStreetMap' : 'External source'} (${value.count})`).join(' · ') || 'None yet'}</p>}
        </div>}

        {activeTool === 'outreach' && <div className="grid gap-5 lg:grid-cols-[.8fr_1.2fr]"><div className="space-y-4"><div><label className="mb-1.5 block text-sm font-semibold text-on-surface">Selected business</label><select className={inputClass} value={selectedLead?.id ?? ''} onChange={(e) => setSelectedLead(leads.find((lead) => lead.id === e.target.value) ?? null)}><option value="">Choose an NJS business from Lead Discovery</option>{leads.filter((lead) => lead.source === 'njs').map((lead) => <option key={lead.id} value={lead.id}>{lead.businessName}</option>)}</select><button className="mt-2 text-xs font-semibold text-primary hover:underline" onClick={() => setActiveTool('leads')}>Find businesses across all sources</button></div><div><label className="mb-1.5 block text-sm font-semibold text-on-surface">Outreach goal</label><input className={inputClass} value={outreachGoal} onChange={(e) => setOutreachGoal(e.target.value)}/></div><div><label className="mb-1.5 block text-sm font-semibold text-on-surface">Tone</label><select className={inputClass} value={outreachTone} onChange={(e) => setOutreachTone(e.target.value)}><option>Professional and direct</option><option>Warm and conversational</option><option>Formal and concise</option><option>Confident and persuasive</option></select></div><button className={primaryButton} disabled={busy || !selectedLead} onClick={draftOutreach}><span className="material-symbols-outlined">edit_note</span> Generate outreach draft</button></div><div className="space-y-3"><label className="text-sm font-semibold text-on-surface">Message editor</label><textarea className={`${inputClass} min-h-72 resize-y leading-relaxed`} value={outreachDraft} onChange={(e) => setOutreachDraft(e.target.value)} placeholder="Your AI-generated message will appear here. You can edit it before saving."/><div className="flex flex-wrap gap-2"><button className={secondaryButton} disabled={!outreachDraft.trim()} onClick={() => { void navigator.clipboard?.writeText(outreachDraft); setNotice('Draft copied to clipboard.'); }}><span className="material-symbols-outlined text-base">content_copy</span> Copy</button><button className={primaryButton} disabled={busy || !outreachDraft.trim()} onClick={saveOutreach}><span className="material-symbols-outlined text-base">save</span> Save draft</button></div><p className="text-xs text-on-surface-variant">Saving stores your draft in NJS. Sending is unavailable because no outbound email provider is configured.</p></div></div>}
      </section>

      <footer className="flex flex-col gap-2 rounded-2xl border border-outline-variant/30 bg-surface-container-low p-4 text-xs text-on-surface-variant sm:flex-row sm:items-center sm:justify-between"><span>AI responses are suggestions. Check important business details before acting on them.</span><button onClick={() => onNavigate('saved-leads')} className="font-semibold text-primary hover:underline">View saved leads and drafts <span className="material-symbols-outlined align-middle text-sm">arrow_forward</span></button></footer>
    </div>
  );
};
