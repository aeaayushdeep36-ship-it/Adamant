/**
 * Strict email format & disposable/temp-mail domain validator.
 */

const EMAIL_FORMAT_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

const TEMP_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '33mail.com',
  'anonbox.net',
  'burnermail.io',
  'crazymailing.com',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'emailfake.com',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.net',
  'guerrillamail.org',
  'harakirimail.com',
  'inboxkitten.com',
  'incognitomail.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailinator.net',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'sharklasers.com',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.net',
  'tempmail.org',
  'tempr.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.net',
  'wegwerfemail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

export interface EmailValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateNonTempEmail(rawEmail: string): EmailValidationResult {
  const normalized = rawEmail.trim().toLowerCase();
  if (!normalized || !EMAIL_FORMAT_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Please enter a valid email address (e.g. name@gmail.com).',
    };
  }

  const domain = normalized.split('@')[1] || '';
  const tld = domain.split('.').pop() || '';
  if (!/^[a-z]{2,24}$/.test(tld)) {
    return {
      valid: false,
      normalized,
      error: 'Please enter a valid email address with a real domain.',
    };
  }

  for (const blocked of TEMP_EMAIL_DOMAINS) {
    if (domain === blocked || domain.endsWith(`.${blocked}`)) {
      return {
        valid: false,
        normalized,
        error: 'Temporary or disposable email addresses are not allowed. Use a real email.',
      };
    }
  }

  return { valid: true, normalized };
}

export function validateMobileNumber(rawPhone: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/[\s()-]/g, '');
  if (!/^\+?\d{10,15}$/.test(digits)) {
    return {
      valid: false,
      normalized: trimmed,
      error: 'Please enter a valid 10-to-15 digit mobile number (e.g. +91 98765 43210).',
    };
  }
  return { valid: true, normalized: trimmed };
}
