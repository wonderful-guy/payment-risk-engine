// Well known throwaway email services. Not exhaustive on purpose: a short,
// reviewed list has fewer false positives than a scraped one. Extend it with
// the rule's `extraDomains` parameter.
export const DISPOSABLE_DOMAINS: readonly string[] = [
  '10minutemail.com', '20minutemail.com', 'anonaddy.me', 'burnermail.io', 'dispostable.com',
  'dropmail.me', 'emailondeck.com', 'fakeinbox.com', 'getairmail.com', 'getnada.com',
  'guerrillamail.com', 'guerrillamail.net', 'guerrillamailblock.com', 'harakirimail.com', 'inboxkitten.com',
  'jetable.org', 'maildrop.cc', 'mailinator.com', 'mailnesia.com', 'mailpoof.com',
  'mintemail.com', 'moakt.com', 'mohmal.com', 'mytemp.email', 'nada.email',
  'sharklasers.com', 'spam4.me', 'spamgourmet.com', 'temp-mail.org', 'tempail.com',
  'tempmail.dev', 'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'trashmail.com',
  'yopmail.com', 'yopmail.net', 'mailcatch.com', 'discard.email', 'mail.tm',
];

/** Matches the domain itself or any subdomain of a listed domain. */
export function isDisposable(domain: string, list: ReadonlySet<string>): boolean {
  const d = domain.toLowerCase();
  if (list.has(d)) return true;
  const parts = d.split('.');
  for (let i = 1; i < parts.length - 1; i++) if (list.has(parts.slice(i).join('.'))) return true;
  return false;
}
