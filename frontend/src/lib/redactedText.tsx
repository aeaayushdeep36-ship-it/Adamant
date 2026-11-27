import React from 'react';

const REDACT_TAGS = new Set([
  '[FAMILY_MEMBER]',
  '[REDACTED_AMOUNT]',
  '[REDACTED_OTP]',
  '[REDACTED_PHONE]',
  '[REDACTED_ACCOUNT]',
  '[REDACTED_EMAIL]',
  '[REDACTED_NAME]',
  '[REDACTED_ADDRESS]',
]);

const REDACT_TAG_PATTERN = /(\[FAMILY_MEMBER\]|\[REDACTED_[A-Z_]+\])/g;

/**
 * Renders PII-redacted text with either blurred privacy pills (`blur`)
 * or inline JSON payload tags (`tag`).
 */
export function renderRedactedText(
  redactedText: string,
  variant: 'blur' | 'tag',
): React.ReactNode {
  if (!redactedText) {
    return variant === 'tag' ? '(idle)' : null;
  }

  const parts = redactedText.split(REDACT_TAG_PATTERN);
  return parts.map((part, i) => {
    if (REDACT_TAGS.has(part)) {
      if (variant === 'blur') {
        const label = part
          .replace('[REDACTED_', '')
          .replace('[FAMILY_MEMBER]', 'NAME')
          .replace(']', '');
        return (
          <span key={i} className="pii-blur">
            {label}
          </span>
        );
      }
      return (
        <span key={i} className="payload-tag">
          {part}
        </span>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}
