import {getSession, updateSession} from './db.js';
import {transcriptForAI} from './byok.js';

const CONFIG_KEY = 'meetingMailSettings';
const KEY_SLOT = 'meetingMailResendKey';
const PERMISSION = {origins: ['https://api.resend.com/*']};
const SEND_URL = 'https://api.resend.com/emails/batch';
const MAX_CONTACTS = 40;

const cleanEmail = address => typeof address === 'string' ? address.trim().toLowerCase() : '';
const isEmail = address => typeof address === 'string' && address.length <= 254 &&
  /^[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(address);
const nameKey = name => typeof name === 'string'
  ? name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR') : '';

export function normalizeMailSettings(input = {}) {
  const settings = input && typeof input === 'object' ? input : {};
  const contacts = Array.isArray(settings.contacts) ? settings.contacts : [];
  return {
    notifyOwner: settings.notifyOwner === true,
    shareTranscript: settings.shareTranscript === true,
    sender: cleanEmail(settings.sender),
    ownerEmail: cleanEmail(settings.ownerEmail),
    contacts: contacts.slice(0, MAX_CONTACTS).map(contact => ({
      name: typeof contact?.name === 'string' ? contact.name.trim().slice(0, 160) : '',
      email: cleanEmail(contact?.email)
    })).filter(contact => nameKey(contact.name) && isEmail(contact.email)),
    activatedAt: Number.isFinite(settings.activatedAt) ? settings.activatedAt : 0,
    revision: typeof settings.revision === 'string' ? settings.revision : ''
  };
}

export function parseRecipients(value) {
  const lines = value.split(/\r?\n/).filter(line => line.trim());
  if (lines.length > MAX_CONTACTS) throw new Error(`Informe até ${MAX_CONTACTS} contatos.`);
  const used = new Set();
  return lines.map((line, index) => {
    const [name = '', address, ...extra] = line.split('|').map(part => part.trim());
    const email = cleanEmail(address);
    const normalized = nameKey(name);
    if (!name || name.length > 160 || !isEmail(email) || extra.length) {
      throw new Error(`Corrija o nome e o e-mail na linha ${index + 1}.`);
    }
    if (used.has(normalized)) throw new Error(`O nome na linha ${index + 1} já foi cadastrado.`);
    used.add(normalized);
    return {name, email};
  });
}

export async function getMailSettings() {
  const stored = await chrome.storage.local.get(CONFIG_KEY);
  return normalizeMailSettings(stored[CONFIG_KEY]);
}

async function mailKey() {
  const stored = await chrome.storage.session.get(KEY_SLOT);
  return typeof stored[KEY_SLOT] === 'string' ? stored[KEY_SLOT] : '';
}

export async function mailKeyReady() {
  return Boolean(await mailKey());
}

export async function saveMailSettings(input, secret, confirmed) {
  const next = normalizeMailSettings(input);
  if (!next.notifyOwner && !next.shareTranscript) {
    await chrome.storage.local.set({[CONFIG_KEY]: next});
    await chrome.storage.session.remove(KEY_SLOT);
    return next;
  }
  if (!confirmed) throw new Error('Confirme o envio de e-mail para futuras reuniões.');
  if (!isEmail(next.sender)) throw new Error('Informe um remetente autorizado no Resend.');
  if (next.notifyOwner && !isEmail(next.ownerEmail)) throw new Error('Informe seu e-mail.');
  if (next.shareTranscript && !next.contacts.length) throw new Error('Cadastre pelo menos um contato para compartilhar.');
  const entered = typeof secret === 'string' ? secret.trim() : '';
  if (entered && (!/^re_[A-Za-z0-9_-]+$/.test(entered) || entered.length > 192)) {
    throw new Error('Informe uma chave de envio do Resend válida.');
  }
  // Chrome permission requests must run before asynchronous storage access in the click handler.
  if (!await chrome.permissions.request(PERMISSION)) throw new Error('O Chrome não concedeu acesso ao Resend.');
  if (!entered && !await mailKeyReady()) throw new Error('Informe sua chave de envio do Resend para esta sessão.');
  const previous = await getMailSettings();
  if (entered) await chrome.storage.session.set({[KEY_SLOT]: entered});
  if (previous.revision && previous.activatedAt &&
      JSON.stringify(next) === JSON.stringify({...previous, activatedAt: 0, revision: ''})) return previous;
  const authorized = {...next, activatedAt: Date.now(), revision: crypto.randomUUID()};
  await chrome.storage.local.set({[CONFIG_KEY]: authorized});
  return authorized;
}

export function suggestedContacts(segments, contacts) {
  const known = new Map();
  for (const segment of segments) {
    const key = nameKey(segment?.name);
    if (!key || typeof segment.speakerId !== 'string' || !segment.speakerId || segment.speakerId === 'local:mic') continue;
    if (!known.has(key)) known.set(key, new Set());
    known.get(key).add(segment.speakerId);
  }
  const byName = new Map();
  for (const contact of contacts) {
    const key = nameKey(contact.name);
    byName.set(key, byName.has(key) ? null : contact);
  }
  const byEmail = new Map();
  for (const [key, contact] of byName) {
    if (contact && isEmail(contact.email) && known.get(key)?.size === 1) {
      byEmail.set(contact.email, {name: contact.name, email: contact.email});
    }
  }
  return [...byEmail.values()];
}

const validId = id => typeof id === 'string' && /^[\w-]{1,120}$/.test(id);
const transcribed = session => session?.status === 'transcribed' && session.transcriptionModel === 'turbo' &&
  Number.isFinite(session.createdAt) && Array.isArray(session.segments) && session.segments.some(segment => segment?.text?.trim());
const eligible = (session, settings, mode) => transcribed(session) && Boolean(settings.revision) &&
  session.mailEligibility?.revision === settings.revision &&
  (mode === 'owner' ? settings.notifyOwner && session.mailEligibility.owner :
    settings.shareTranscript && session.mailEligibility.share);
const receiptFor = (session, mode) => session.mailDelivery?.[mode] ||
  (session.mailDelivery?.claim ? {status: session.mailDelivery.status === 'sent' ? 'sent' : 'unknown'} : undefined);
const retryable = receipt => !receipt || ['rejected', 'cancelled'].includes(receipt.status);

function messagesForDelivery(session, settings, mode, selected) {
  if (!isEmail(settings.sender)) return [];
  const subject = 'Transcrição de ' + new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short'}).format(session.createdAt);
  const message = (recipient, text) => ({from: settings.sender, to: [recipient], subject, text});
  if (mode === 'owner') {
    return isEmail(settings.ownerEmail) ?
      [message(settings.ownerEmail, 'A transcrição da reunião está pronta no Fala Local deste computador.')] : [];
  }
  const candidates = new Map(suggestedContacts(session.segments, settings.contacts)
    .map(contact => [contact.email, contact.name]));
  for (const contact of selected) {
    if (!candidates.has(contact.email) || candidates.get(contact.email) !== contact.name) return [];
  }
  const transcript = transcriptForAI(session.segments);
  return selected.map(contact => message(contact.email, transcript));
}

async function sendMail(id, settings, mode, selected, manual) {
  const secret = await mailKey();
  if (!secret || !await chrome.permissions.contains(PERMISSION)) return {status: 'needs-key'};
  const claim = crypto.randomUUID();
  let batch = [];
  const record = await updateSession(id, current => {
    const previous = receiptFor(current, mode);
    if (!eligible(current, settings, mode) || !retryable(previous) || (previous && !manual)) return current;
    batch = messagesForDelivery(current, settings, mode, selected);
    return batch.length ? {...current, mailDelivery: {
      ...current.mailDelivery, [mode]: {claim, status: 'sending', count: batch.length}
    }} : current;
  });
  if (receiptFor(record, mode)?.claim !== claim || !batch.length) return {status: 'skipped'};

  let status = 'cancelled';
  try {
    if ((await getMailSettings()).revision === settings.revision && await mailKey() === secret &&
        await chrome.permissions.contains(PERMISSION)) {
      const response = await fetch(SEND_URL, {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
        signal: AbortSignal.timeout(12000),
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + secret,
          'Idempotency-Key': 'fala-local/' + mode + '-' + id},
        body: JSON.stringify(batch)
      });
      const payload = response.ok ? await response.json().catch(() => null) : null;
      if (!response.ok) {
        // Authorization rejections occur before delivery. An ambiguous result never enables a resend.
        status = [401, 403].includes(response.status) ? 'rejected' : 'unknown';
      } else {
        const confirmed = Array.isArray(payload?.data) && payload.data.length === batch.length &&
          payload.data.every(item => typeof item?.id === 'string' && item.id);
        status = confirmed ? 'sent' : 'unknown';
      }
    }
  } catch {
    // A transport error may follow successful delivery; keep the durable claim and avoid an automatic resend.
    status = 'unknown';
  }
  await updateSession(id, current => receiptFor(current, mode)?.claim === claim ? {
    ...current, mailDelivery: {...current.mailDelivery, [mode]: {claim, status, count: batch.length}}
  } : current);
  return {status, count: batch.length};
}

// Called by the background when Turbo finalizes. A missing key leaves the enrolled meeting recoverable.
export async function deliverMeetingMail(session) {
  if (!transcribed(session) || !validId(session.id)) return {status: 'skipped'};
  const settings = await getMailSettings();
  if ((!settings.notifyOwner && !settings.shareTranscript) || !settings.revision || !settings.activatedAt ||
      session.createdAt < settings.activatedAt) return {status: 'skipped'};
  const record = await updateSession(session.id, current => {
    if (current.mailEligibility || !transcribed(current) || current.createdAt < settings.activatedAt) return current;
    return {...current, mailEligibility: {revision: settings.revision, owner: settings.notifyOwner,
      share: settings.shareTranscript}};
  });
  if (!eligible(record, settings, 'owner') || receiptFor(record, 'owner')) return {status: 'skipped'};
  return sendMail(record.id, settings, 'owner', [], false);
}

export async function getMeetingMailReview(id) {
  if (!validId(id)) return null;
  const [session, settings] = await Promise.all([getSession(id), getMailSettings()]);
  const owner = eligible(session, settings, 'owner');
  const share = eligible(session, settings, 'share');
  if (!owner && !share) return null;
  const ownerReceipt = owner ? receiptFor(session, 'owner') : undefined;
  const shareReceipt = share ? receiptFor(session, 'share') : undefined;
  return {
    revision: settings.revision,
    ready: await mailKeyReady() && await chrome.permissions.contains(PERMISSION),
    ownerEmail: owner ? settings.ownerEmail : '',
    ownerStatus: ownerReceipt?.status || '',
    ownerAvailable: owner && retryable(ownerReceipt),
    shareStatus: shareReceipt?.status || '',
    shareAvailable: share && retryable(shareReceipt),
    contacts: share ? suggestedContacts(session.segments, settings.contacts) : []
  };
}

export async function retryMeetingMailNotice(id, revision) {
  const settings = await getMailSettings();
  if (!validId(id) || !settings.notifyOwner || !settings.revision || settings.revision !== revision) return {status: 'skipped'};
  return sendMail(id, settings, 'owner', [], true);
}

export async function shareMeetingMail(id, {revision, recipients, confirmed} = {}) {
  if (!validId(id) || confirmed !== true || !Array.isArray(recipients) || !recipients.length ||
      recipients.length > MAX_CONTACTS) return {status: 'skipped'};
  const emails = new Set();
  for (const recipient of recipients) {
    if (!recipient?.name || !isEmail(recipient.email) || emails.has(recipient.email)) return {status: 'skipped'};
    emails.add(recipient.email);
  }
  const settings = await getMailSettings();
  if (!settings.shareTranscript || !settings.revision || settings.revision !== revision) return {status: 'skipped'};
  return sendMail(id, settings, 'share', recipients, true);
}
