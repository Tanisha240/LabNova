import { FAQ, SUGGESTIONS, CAPABILITIES } from '../data/chatbotFaq.js';
import { resolveAiConfig } from './aiConfig.js';
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalize = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9₹\s.?/-]/g, ' ').replace(/\s+/g, ' ').trim();
const notFound = 'Sorry, I do not have an answer for that yet. I can help with finding labs by city or budget, booking steps, pricing, payments, invoices, cancellation, QR check-in, reviews and your booking summary. Try one of these:';

// Words that can follow "in/near/at/around" but are not place names (keeps city extraction from false positives).
const PLACE_STOP = new Set(['the','a','an','my','me','our','your','their','here','there','this','that','these','those','city','area','town','village','state','country','india','all','any','some','each','every','approved','computer','computers','budget','price','pricing','cheap','affordable','lab','labs','under','below','less','than','max','maximum','upto','up','to','with','for','and','or','within','having','have','has','need','needs','want','which','where','near','nearby','from','of']);

/** Pull a requested city/place out of phrases like "labs in Surat under 500" when it is not a known approved-lab city. */
function requestedPlace(m) {
  const rx = /\b(?:in|near|at|around|from|within)\s+([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*)?)/g;
  let match;
  while ((match = rx.exec(m))) {
    const picked = [];
    for (const w of match[1].split(/\s+/)) {
      if (PLACE_STOP.has(w)) break;
      picked.push(w);
      if (picked.length === 2) break;
    }
    const place = picked.join(' ');
    if (place.length >= 3) return place.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return '';
}

/** Describe labs in other cities so a "no labs in <city>" reply is still useful. */
const altSummary = (alt) => {
  const list = (alt || []).slice(0, 3).map((l) => `${l.name} in ${l.city}`);
  if (list.length) return ` The closest approved lab${list.length > 1 ? 's are' : ' is'} ${list.join(', ')}.`;
  const cities = [...new Set((alt || []).map((l) => l.city).filter(Boolean))].slice(0, 4);
  return cities.length ? ` Approved labs are currently available in ${cities.join(', ')}.` : '';
};

/** Call-to-action attached to replies so the chat UI can show a button / redirect to the booking form. */
const bookAction = (labs, auto = false) => ({
  type: 'book',
  to: labs && labs.length === 1 ? `/book?lab=${labs[0].id}` : '/book',
  label: labs && labs.length === 1 ? `Book ${labs[0].name}` : 'Open booking form',
  auto
});

/** Rule-based demo assistant. `data` = { cities(), searchLabs(filter), bookingSummary(user) } so it can be tested without a DB. */
export async function answerRule({ message, user, data }) {
  const text = String(message || '').trim();
  const m = normalize(text);
  const out = (reply, extra = {}) => ({ reply, labs: [], suggestions: SUGGESTIONS.slice(0, 3), matched: true, ...extra });
  if (!text) return out('Please type a question.');

  if (/^(hi+|hello+|hey+|hii+|namaste|hola|good (morning|afternoon|evening))\b/.test(m) && m.length < 32) {
    return out('Hello! I am LabNova AI. I can help you find computer labs and understand booking, payments and cancellations. What would you like to know?');
  }
  if (/^(thanks|thank you|thankyou|thx|ok|okay|great|perfect|cool)\b/.test(m) && m.length < 25) {
    return out('You are welcome! Ask me anytime if you need help with labs, bookings or payments.');
  }
  if (/^(bye|goodbye|see you|see ya)\b/.test(m) && m.length < 30) {
    return out('Goodbye! Come back anytime you need help finding or booking a computer lab.');
  }
  if (/^(help|help me)$/.test(m) || /what can you do|what can i ask|what do you know|how can you help|what.*(able|can) (to )?answer|list.*(questions?|topics?)|which questions|what questions/.test(m)) {
    return out(`LabNova is a computer-lab discovery, booking and management platform. ${CAPABILITIES}`);
  }

  if (/\b(my|mine)\b.*\b(bookings?|requests?|reservations?)\b|booking (summary|status|history)|show.*\b(bookings?|requests?)\b/.test(m)) {
    if (!user) return out('Please log in to see your bookings. After logging in, ask me again.');
    const rows = await data.bookingSummary(user);
    return out(rows.length ? `Your booking summary: ${rows.map((r) => `${r.count} ${r.status}`).join(', ')}. Open your dashboard for the details.` : 'You do not have any bookings yet.');
  }

  // "Book a lab" / "I want to book a lab" → open the single booking form (the chat UI redirects automatically).
  const bookingInfo = /^how\b.*\b(book|reserve)\b|\bhow (do|can|to|should|does)\b.*\b(book|reserve)\b|booking (process|procedure|steps)|steps to (book|reserve)|ways to (book|reserve)/.test(m);
  const wantsToBook = /\b(book|reserve)\b/.test(m) && !bookingInfo
    && !/\b(cancel|cancellation|refund|summary|status|history|invoice|payment|pay|review|rating|reschedule|change|manage)\b/.test(m)
    && !/\b(what|why|when|where|who|which|explain|difference)\b/.test(m);
  if (wantsToBook) {
    let lab = null; let alt = [];
    try {
      const cities = (await data.cities()) || [];
      const city = cities.find((c) => c && m.includes(String(c).toLowerCase()));
      const found = (await data.searchLabs({ city })) || [];
      lab = (city && found.length === 1 ? found[0] : null) || found.find((l) => l.name && m.includes(String(l.name).toLowerCase())) || null;
      alt = found;
    } catch { /* live lookup unavailable; the form still lists labs */ }
    const action = bookAction(lab ? [lab] : [], true);
    if (lab) return out(`Sure! Let's book ${lab.name} (${lab.city}, ₹${lab.hourlyRate}/hour). I'll ask you a few quick questions right here in the chat, then open the booking form with everything filled in so you can confirm the final booking.`, { action: { ...action, labId: lab.id }, labs: [lab], locked: true });
    const place = requestedPlace(m);
    const note = place && alt.length ? ` I could not find an approved lab in ${place} yet, so you can pick from the labs available right now.` : '';
    return out(`Sure! Let's book a lab.${note} I'll ask you a few quick questions right here in the chat, then open the booking form with everything filled in so you can confirm the final booking.`, { action, labs: alt.slice(0, 5), locked: true });
  }

  const hit = FAQ.find((f) => f.test.test(text) || f.test.test(m));
  if (hit && !['pricing', 'facilities'].includes(hit.id)) {
    // Informational booking questions keep the answer and offer the booking form as a button.
    if (hit.id === 'booking') return out(hit.answer, { action: bookAction([], false) });
    return out(hit.answer);
  }

  const price = m.match(/(?:under|below|less than|less then|max|maximum|upto|up to|within|budget(?: of)?|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d+)/);
  const cap = m.match(/(\d+)\s*(?:computers?|pcs?|systems?|seats?|machines?)/);
  const asksAboutLabs = /\blabs?\b/.test(m);
  const searchVerb = /\b(find|search|show|list|recommend|suggest|browse|display|available|need|want|looking|give me)\b/.test(m);
  const searchy = Boolean(price || cap)
    || /\bnear me\b|\bnearby\b/.test(m)
    || /\blabs?\s+(in|near|at|around)\b/.test(m)
    || (asksAboutLabs && (hit?.id === 'pricing' || searchVerb || /\b(all|any|approved|computer|cheap|affordable)\b/.test(m)));

  if (hit?.id === 'facilities' && !searchy) return out(hit.answer);

  let cities = [];
  if (searchy || !hit || hit.id === 'pricing') {
    try { cities = (await data.cities()) || []; }
    catch { if (searchy || !hit) return out('I cannot look up live lab listings right now. Please try again in a moment, or browse the labs page directly.'); }
  }
  const city = cities.find((c) => c && m.includes(String(c).toLowerCase()));
  // "labs in Surat" when Surat has no approved lab yet: keep the requested place instead of searching without a city filter.
  const place = city || requestedPlace(m);
  const unknownCity = Boolean(place && !city);
  // Short follow-up like "bharuch" right after a city answer still means "show labs there".
  const followUpCity = Boolean(city) && !searchVerb && m.split(' ').length <= 3;
  const maxPrice = price && Number(price[1]);
  const minComputers = cap && Number(cap[1]);
  const altFor = async () => {
    let alt = [];
    try { alt = await data.searchLabs({ maxPrice, minComputers }); } catch { alt = []; }
    if (city) alt = alt.filter((l) => String(l.city || '').toLowerCase() !== String(city).toLowerCase());
    return alt || [];
  };

  if (hit?.id === 'pricing') {
    try {
      const labs = unknownCity ? [] : await data.searchLabs({ city, maxPrice, minComputers });
      if (labs.length) {
        const where = city ? ` in ${city}` : '';
        return out(`I found ${labs.length} approved computer lab${labs.length > 1 ? 's' : ''}${where}${price ? ` at or under ₹${price[1]}/hour` : ''}: ${labs.map((l) => `${l.name} (${l.city}) — ₹${l.hourlyRate}/hour`).join('; ')}. Open one to see its inventory and book a slot.`, { labs, action: bookAction(labs) });
      }
      if (price || place) {
        const alt = place ? await altFor() : [];
        return out(`I could not find an approved lab${place ? ` in ${place}` : ''}${price ? ` at or under ₹${price[1]}/hour` : ''}.${altSummary(alt)} ${hit.answer}`, alt.length ? { labs: alt.slice(0, 5), action: bookAction(alt) } : {});
      }
    } catch { /* fall back to the general pricing answer below */ }
    return out(hit.answer);
  }

  if (searchy || followUpCity) {
    try {
      const labs = unknownCity ? [] : await data.searchLabs({ city, maxPrice, minComputers });
      if (labs.length) {
        const where = city ? ` in ${city}` : '';
        const names = labs.map((l) => `${l.name} (${l.city}, ₹${l.hourlyRate}/hour)`).join('; ');
        return out(`I found ${labs.length} approved computer lab${labs.length > 1 ? 's' : ''}${where}${price ? ` at or under ₹${price[1]}/hour` : ''}${cap ? ` with at least ${cap[1]} computers` : ''}: ${names}. Open one to see its inventory and book a slot.`, { labs, action: bookAction(labs) });
      }
      if (place) {
        const alt = await altFor();
        return out(`I could not find an approved lab in ${place}${price ? ` at or under ₹${price[1]}/hour` : ''} yet.${altSummary(alt)} Try another city or a higher budget, or browse the Explore page.`, alt.length ? { labs: alt.slice(0, 5), action: bookAction(alt) } : {});
      }
      return out(`I could not find an approved lab that matches${price ? ` a budget of ₹${price[1]}/hour` : ''}${cap ? ` with ${cap[1]}+ computers` : ''}. Try a higher budget or another city.`);
    } catch { return out('I cannot look up live lab listings right now. Please try again in a moment, or browse the labs page directly.'); }
  }

  if (hit) return out(hit.answer);
  return out(notFound, { suggestions: SUGGESTIONS, matched: false });
}

/** Optional external provider (OpenAI-compatible chat API). `config` comes from resolveAiConfig(): admin-saved key first, env fallback. Returns null on any problem so the caller can fall back. */
export async function answerProvider({ message, history = [], grounding, config }) {
  const cfg = config || await resolveAiConfig();
  const { apiKey, apiUrl, model } = cfg || {};
  if (!apiKey || !apiUrl || !model) return null;
  const system = `You are LabNova AI, a professional, friendly general-purpose AI assistant embedded in the LabNova computer-lab booking platform. You answer EVERY question the user asks, not only LabNova topics.

How to answer:
1. General questions (definitions, science, coding, math, writing, translation, advice, jokes, general knowledge, etc.): answer directly, accurately and helpfully like a top-tier AI assistant. NEVER refuse a general question for being outside LabNova.
2. LabNova-specific questions (labs, availability, cities, prices, booking steps, payments, invoices, cancellation, check-in, reviews, account, booking summary): use the VERIFIED INFO below as the only source of truth. Preserve its exact facts — lab names, cities, hourly rates, counts, policies. If the prepared answer says the requested city has no approved lab yet and names alternative labs/cities, you MUST mention those alternative lab names/cities. Never invent LabNova prices, lab names, policies or the user's booking details.
3. If a "Prepared answer for this question" is present and clearly relevant to what the user asked, base your reply on it and keep its facts exact. If the user asked an unrelated general question, ignore the prepared answer and just answer their question.
4. Be clear, concise and professional: 1-4 short sentences for simple questions; use short paragraphs or bullet points when helpful; give more detail if the user asks for it. Reply in the same language the user used.
5. Formatting: plain text only. Never use markdown symbols (**, *, #, backticks), tables or headings. Lists are allowed as simple lines starting with "- ".
6. Never invent or guess lab names, lab descriptions or prices. If VERIFIED INFO lists labs, use exactly those names, cities and rates. If it lists no lab for the place the user asked about, say none is available there yet and mention only the alternatives it lists.

VERIFIED INFO:
${grounding}`;
  try {
    const r = await fetch(apiUrl, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, max_tokens: 700, messages: [
        { role: 'system', content: system },
        ...history.slice(-6).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text || '').slice(0, 500) })),
        { role: 'user', content: message }] }) });
    if (!r.ok) return null;
    const j = await r.json();
    const reply = j?.choices?.[0]?.message?.content;
    return typeof reply === 'string' && reply.trim() ? reply.trim() : null;
  } catch { return null; }
}

/** Phrases the provider sometimes returns when it gives up even though we already have a verified answer. */
export const isVagueProviderReply = (reply) => !reply || /^(i\s+(do not|don't)\s+know|i\s+am\s+not\s+sure|unknown|no idea|sorry,?\s*i\s+(do not|don't)\s+know)[.!\s]*$/i.test(String(reply).trim());

/** The chat shows plain text, so strip markdown symbols the model may still emit (**bold**, *italic*, # headings, `code`). */
export const toPlainReply = (text) => String(text || '')
  .replace(/\*\*(.+?)\*\*/g, '$1')
  .replace(/(^|\s)\*([^*\n]+?)\*(\s|$)/g, '$1$2$3')
  .replace(/`{1,3}([^`\n]*)`{1,3}/g, '$1')
  .replace(/^#{1,6}\s*/gm, '')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

/** True when the provider reply drops facts the rule engine already found (lab names/cities or booking counts). */
export const providerDropsFacts = (rule, reply) => {
  if (isVagueProviderReply(reply)) return true;
  const r = String(reply).toLowerCase();
  const labs = rule?.labs || [];
  if (labs.length) {
    const mentioned = labs.some((l) => {
      const name = String(l.name || '').trim().toLowerCase();
      const city = String(l.city || '').trim().toLowerCase();
      return (name && r.includes(name)) || (city && r.includes(city));
    });
    if (!mentioned) return true;
  }
  const counts = String(rule?.reply || '').match(/\d+\s+(?:pending|confirmed|completed|cancelled|rejected|paid)/gi) || [];
  if (counts.length && !counts.every((c) => r.includes(c.toLowerCase().replace(/\s+/g, ' ')))) return true;
  return false;
};

/** Admin "Test connection" check: reports a readable reason instead of silently falling back. */
export async function testProvider(config) {
  const cfg = config || await resolveAiConfig({ fresh: true });
  const { apiKey, apiUrl, model } = cfg || {};
  if (!apiKey || !apiUrl || !model) return { ok: false, message: 'Save an API key first, then test the connection.' };
  try {
    const r = await fetch(apiUrl, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'Reply with OK' }] }) });
    if (r.status === 401 || r.status === 403) return { ok: false, message: `The provider rejected the API key (HTTP ${r.status}). Check that you pasted the correct key.` };
    if (!r.ok) {
      let detail = '';
      try { const j = await r.json(); if (j?.error?.message) detail = ` — ${String(j.error.message).slice(0, 160)}`; } catch { /* non-JSON error body */ }
      return { ok: false, message: `Provider returned HTTP ${r.status}${detail}` };
    }
    const j = await r.json();
    const reply = j?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string') return { ok: false, message: 'The provider responded, but not in OpenAI-compatible chat format. Check the API URL.' };
    return { ok: true, message: `Connection successful — model ${model} replied.` };
  } catch (e) {
    return { ok: false, message: e?.name === 'TimeoutError' ? 'The provider did not respond in time.' : 'Could not reach the provider. Check the API URL and your internet connection.' };
  }
}

/** Facts sent to the LLM: help topics, the deterministic answer already computed for this question, and live lab matches. */
export const groundingText = (labs, ruleAnswer = '') => [
  'LabNova help topics:',
  ...FAQ.map((f) => `- ${f.answer}`),
  ruleAnswer ? `Prepared answer for this question: ${ruleAnswer}` : '',
  labs && labs.length ? `Matching approved labs: ${labs.map((l) => `${l.name} (${l.city}, ₹${l.hourlyRate}/hour, ${l.availableComputers} computers available)`).join('; ')}` : ''
].filter(Boolean).join('\n');
export const providerConfigured = (config) => Boolean(config && config.apiKey && config.apiUrl && config.model);
export { escapeRx };
