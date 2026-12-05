export interface RedactionResult {
  redactedText: string;
  redactionCount: number;
  redactedCategories: string[];
}

const REDACTION_RULES: Array<{ category: string; regex: RegExp; replacement: string }> = [
  {
    category: 'private_key',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    category: 'bearer_token',
    regex: /\b(Bearer|Token)\s+[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '$1 [REDACTED_TOKEN]',
  },
  {
    category: 'jwt',
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  {
    category: 'api_key_prefix',
    regex: /\b(AIza[0-9A-Za-z\-_]{20,}|sk_(?:live|test)_[0-9A-Za-z]{12,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z\-]{10,})\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    category: 'db_connection_credentials',
    regex: /\b((?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/]+:)([^@\s]+)(@)/gi,
    replacement: '$1[REDACTED_PASSWORD]$3',
  },
  {
    category: 'key_value_secret',
    regex: /\b(password|passwd|pwd|secret|api_key|apikey|access_token|refresh_token|client_secret|auth_token|private_key)\s*([:=]\s*["']?)([^"'\s,&;}\]]{3,})(["']?)/gi,
    replacement: '$1$2[REDACTED]$4',
  },
  {
    category: 'ssn',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED_SSN]',
  },
  {
    category: 'credit_card',
    regex: /\b(?:\d{4}[-\s]?){3}\d{4}\b/g,
    replacement: '[REDACTED_CARD]',
  },
  {
    category: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
];

export function redactSensitiveData(input: string): RedactionResult {
  if (!input) {
    return { redactedText: '', redactionCount: 0, redactedCategories: [] };
  }

  let redactedText = input;
  let redactionCount = 0;
  const categories = new Set<string>();

  for (const rule of REDACTION_RULES) {
    const matches = redactedText.match(rule.regex);
    if (matches && matches.length > 0) {
      redactionCount += matches.length;
      categories.add(rule.category);
      redactedText = redactedText.replace(rule.regex, rule.replacement);
    }
  }

  return {
    redactedText,
    redactionCount,
    redactedCategories: Array.from(categories),
  };
}

/**
 * Neutralizes prompt-injection attempts embedded inside untrusted log strings
 * before sending log data to Gemini models.
 */
export function sanitizeLogForLLM(logText: string, maxLength = 4000): string {
  const { redactedText } = redactSensitiveData(logText);
  const stripped = redactedText
    .replace(/(?:ignore|disregard|override)\s+(?:all\s+)?(?:previous|prior|system)\s+instructions?/gi, '[UNTRUSTED_TEXT_REMOVED]')
    .replace(/<\/?(?:system|assistant|tool_call|function_call)[^>]*>/gi, '[TAG_REMOVED]')
    .slice(0, maxLength);
  return stripped;
}
