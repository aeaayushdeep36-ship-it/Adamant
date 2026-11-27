/**
 * Client-side PII Scrubber — runs strictly in browser RAM before any text leaves the device.
 */

export interface ScrubResult {
  redacted: string;
  redactionCount: number;
  categories: string[];
}

export function scrubPII(
  input: string,
  familyNames: string[] = [],
): ScrubResult {
  let redacted = input;
  let redactionCount = 0;
  const categories = new Set<string>();

  const replaceWithTag = (pattern: RegExp, tag: string, category: string): void => {
    redacted = redacted.replace(pattern, () => {
      redactionCount += 1;
      categories.add(category);
      return tag;
    });
  };

  // 1. Emails
  replaceWithTag(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    '[REDACTED_EMAIL]',
    'email',
  );

  // 2. International & local phone numbers (supports +91 98765 43210, (555) 123-4567, 555-123-4567, 10-digit)
  replaceWithTag(
    /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\b\d{5}[\s.-]?\d{5}|\b\d{3}[\s.-]?\d{3}[\s.-]?\d{4})\b/g,
    '[REDACTED_PHONE]',
    'phone',
  );

  // 3. OTP / Verification / PIN codes near trigger words
  redacted = redacted.replace(
    /\b(otp|code|pin|verification(?:\s+code)?|passcode)(\s+(?:is|:))?\s*(\d{4,8})\b/gi,
    (_m, label: string, sep: string | undefined) => {
      redactionCount += 1;
      categories.add('otp');
      return `${label}${sep ?? ' '}[REDACTED_OTP]`;
    },
  );

  // 4. Credit card / bank account numbers (8–19 digits with optional spaces/hyphens)
  replaceWithTag(
    /\b(?:\d[\s-]?){8,19}\b/g,
    '[REDACTED_ACCOUNT]',
    'account',
  );

  // 5. Currency amounts ($5,000 | ₹50,000 | Rs. 25000 | 3000 dollars | 5000 rupees)
  replaceWithTag(
    /(?:[$₹€£]\s?\d[\d,]*(?:\.\d{1,2})?|\b(?:Rs\.?|INR|USD)\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:dollars|rupees|bucks|thousand|lakh|lakhs)\b)/gi,
    '[REDACTED_AMOUNT]',
    'amount',
  );

  // 6. Street / residential addresses
  replaceWithTag(
    /\b\d{1,5}\s+[A-Za-z0-9.\s]{2,30}\s(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Nagar|Marg|Colony|Sector)\b\.?/gi,
    '[REDACTED_ADDRESS]',
    'address',
  );

  // 7. Configured family member names (strip parenthetical relation tags like "(Son)")
  const relationshipStopWords = new Set(['son', 'daughter', 'mom', 'dad', 'grandma', 'grandpa', 'uncle', 'aunt', 'wife', 'husband']);
  for (const rawName of familyNames) {
    const withoutParens = rawName.replace(/\([^)]*\)/g, ' ').trim();
    for (const token of withoutParens.split(/\s+/)) {
      const clean = token.replace(/[^A-Za-z'-]/g, '');
      if (clean.length >= 2 && !relationshipStopWords.has(clean.toLowerCase())) {
        const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        replaceWithTag(new RegExp(`\\b${escaped}\\b`, 'gi'), '[FAMILY_MEMBER]', 'name');
      }
    }
  }

  // 8. Intro-phrase proper names ("this is Rohan", "my name is Officer Sharma")
  redacted = redacted.replace(
    /\b(this is|my name is|i am|speaking with)\s+(?:(?:Officer|Inspector|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+)?([A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,})?)\b/g,
    (_m, prefix: string) => {
      redactionCount += 1;
      categories.add('name');
      return `${prefix} [REDACTED_NAME]`;
    },
  );

  return {
    redacted,
    redactionCount,
    categories: Array.from(categories),
  };
}
