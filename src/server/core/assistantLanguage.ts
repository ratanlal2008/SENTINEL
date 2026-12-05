import type {
  DetectedLanguageResult,
  LanguageMetadata,
  ResolvedLanguageCode,
  SupportedLanguageCode,
} from '../../shared/chatTypes.ts';
import { redactSensitiveData, sanitizeLogForLLM } from './redaction.ts';

export const SUPPORTED_LANGUAGES: Record<ResolvedLanguageCode, LanguageMetadata> = {
  en: {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    bcp47: 'en-US',
    scriptName: 'Latin',
    samplePrompts: [
      'Hawkeye, check the recovery status and explain the previous repair.',
      'Hawkeye, find the root cause of the latest critical error.',
      'Hawkeye, generate a debugging solution for the active incident.',
      'What is the current website status?',
    ],
  },
  ta: {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    bcp47: 'ta-IN',
    scriptName: 'Tamil',
    samplePrompts: [
      'என்னுடைய website-ல் ஏன் error வருகிறது?',
      'தற்போதைய website மற்றும் server status என்ன?',
      'சமீபத்திய critical incident-ன் root cause என்ன?',
      'முந்தைய Auto Repair வெற்றிகரமாக verified ஆனதா?',
    ],
  },
  hi: {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    bcp47: 'hi-IN',
    scriptName: 'Devanagari',
    samplePrompts: [
      'मेरी वेबसाइट में यह error क्यों आ रहा है?',
      'वर्तमान website और server status क्या है?',
      'नवीनतम critical incident का root cause बताइए।',
      'क्या पिछली repair सफलतापूर्वक verify हुई?',
    ],
  },
  te: {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    bcp47: 'te-IN',
    scriptName: 'Telugu',
    samplePrompts: [
      'నా website లో ఈ error ఎందుకు వస్తోంది?',
      'ప్రస్తుత server health మరియు active incidents ఎలా ఉన్నాయి?',
      'తాజా critical incident యొక్క root cause ఏమిటి?',
      'గత repair విజయవంతంగా verify అయిందా?',
    ],
  },
  kn: {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    bcp47: 'kn-IN',
    scriptName: 'Kannada',
    samplePrompts: [
      'ನನ್ನ website ನಲ್ಲಿ ಈ error ಯಾಕೆ ಬರುತ್ತಿದೆ?',
      'ಪ್ರಸ್ತುತ website ಮತ್ತು active incidents status ಹೇಗಿದೆ?',
      'ಇತ್ತೀಚಿನ critical incident ನ root cause ಏನು?',
      'ಹಿಂದಿನ repair ಯಶಸ್ವಿಯಾಗಿ verify ಆಯಿತೇ?',
    ],
  },
  ml: {
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    bcp47: 'ml-IN',
    scriptName: 'Malayalam',
    samplePrompts: [
      'എന്റെ website-ൽ ഈ error എന്തുകൊണ്ടാണ് വരുന്നത്?',
      'ഇപ്പോഴത്തെ website status-ഉം active incidents-ഉം എങ്ങനെയാണ്?',
      'ഏറ്റവും പുതിയ critical incident-ന്റെ root cause എന്താണ്?',
      'കഴിഞ്ഞ repair വിജയകരമായി verify ആയോ?',
    ],
  },
};

export const LANGUAGE_LIST: LanguageMetadata[] = Object.values(SUPPORTED_LANGUAGES);

const SCRIPT_PATTERNS: Array<{ code: ResolvedLanguageCode; regex: RegExp }> = [
  { code: 'ta', regex: /[\u0B80-\u0BFF]/g },
  { code: 'hi', regex: /[\u0900-\u097F]/g },
  { code: 'te', regex: /[\u0C00-\u0C7F]/g },
  { code: 'kn', regex: /[\u0C80-\u0CFF]/g },
  { code: 'ml', regex: /[\u0D00-\u0D7F]/g },
];

// Explicit language switch commands like "Explain this in Tamil" or "Respond in Hindi"
const EXPLICIT_LANGUAGE_REQUESTS: Array<{ code: ResolvedLanguageCode; regex: RegExp }> = [
  { code: 'ta', regex: /\b(in\s+tamil|tamil\s+la|tamil-la|தமிழில்|தமிழ்ல)\b/i },
  { code: 'hi', regex: /\b(in\s+hindi|hindi\s+mein|hindi\s+me|हिंदी\s+में|हिन्दी\s+में)\b/i },
  { code: 'te', regex: /\b(in\s+telugu|telugu\s+lo|తెలుగులో)\b/i },
  { code: 'kn', regex: /\b(in\s+kannada|kannada\s+dalli|ಕನ್ನಡದಲ್ಲಿ)\b/i },
  { code: 'ml', regex: /\b(in\s+malayalam|malayalam\s+il|മലയാളത്തിൽ)\b/i },
  { code: 'en', regex: /\b(in\s+english|english\s+mein|english\s+la)\b/i },
];

// Common transliterated phrases (Tanglish, Hinglish, Tenglish, Kanglish, Manglish)
const TRANSLITERATION_SIGNALS: Array<{ code: ResolvedLanguageCode; regex: RegExp }> = [
  {
    code: 'ta',
    regex: /\b(ennoda|enoda|epdi|eppadi|yen|enna|varuthu|varudhu|aachu|sollu|sollunga|irukku|pannunga|panrathu|vanakkam|nandri|la\s+error)\b/i,
  },
  {
    code: 'hi',
    regex: /\b(meri|mera|mere|kyun|kyu|kya|kaise|batao|bataiye|chal\s+rahi|aa\s+raha|aa\s+rahi|karo|kardo|theek|hua|hai|hain|nahi|namaste|dhanyavaad)\b/i,
  },
  {
    code: 'te',
    regex: /\b(naa|enduku|ela|undi|vastundi|vasthundi|cheppandi|cheppu|chesindi|ayindi|avuthundi|namaskaram)\b/i,
  },
  {
    code: 'kn',
    regex: /\b(nanna|yaake|yake|hege|ide|baruttide|bartide|heli|maadi|aagide|namaskara)\b/i,
  },
  {
    code: 'ml',
    regex: /\b(ente|enthukond|enthukonda|engane|aanu|varunnu|parayu|cheyyu|aayirunno|namaskaram)\b/i,
  },
];

export function isValidLanguageCode(code: string | undefined | null): code is SupportedLanguageCode {
  return (
    code === 'auto' ||
    code === 'en' ||
    code === 'ta' ||
    code === 'hi' ||
    code === 'te' ||
    code === 'kn' ||
    code === 'ml'
  );
}

/**
 * Deterministic multilingual language detector supporting native scripts,
 * explicit switch instructions ("Explain this in Tamil"), Romanized mixed-language
 * input (Tanglish, Hinglish, etc.), manual overrides, and conversation language memory.
 */
export function detectLanguageFromText(
  text: string,
  preferredLanguage: SupportedLanguageCode = 'auto',
  sessionLanguage: ResolvedLanguageCode = 'en'
): DetectedLanguageResult {
  const trimmed = (text || '').trim();
  const hasLatinWords = /[a-zA-Z]{2,}/.test(trimmed);

  // 1. Honor explicit in-message switch request even if preferredLanguage was previously set
  for (const rule of EXPLICIT_LANGUAGE_REQUESTS) {
    if (rule.regex.test(trimmed)) {
      const meta = SUPPORTED_LANGUAGES[rule.code];
      return {
        code: meta.code,
        name: meta.name,
        nativeName: meta.nativeName,
        bcp47: meta.bcp47,
        isMixed: rule.code !== 'en' && hasLatinWords,
        source: 'manual',
      };
    }
  }

  // 2. If user manually pinned a specific language (not 'auto'), honor it consistently
  if (preferredLanguage !== 'auto' && SUPPORTED_LANGUAGES[preferredLanguage]) {
    const meta = SUPPORTED_LANGUAGES[preferredLanguage];
    const hasNative = SCRIPT_PATTERNS.some((p) => p.code === preferredLanguage && p.regex.test(trimmed));
    return {
      code: meta.code,
      name: meta.name,
      nativeName: meta.nativeName,
      bcp47: meta.bcp47,
      isMixed: preferredLanguage !== 'en' && (hasNative && hasLatinWords),
      source: 'manual',
    };
  }

  // 3. Detect dominant native Unicode script (Tamil, Devanagari/Hindi, Telugu, Kannada, Malayalam)
  let bestScript: { code: ResolvedLanguageCode; count: number } | null = null;
  for (const pattern of SCRIPT_PATTERNS) {
    const matches = trimmed.match(pattern.regex);
    const count = matches ? matches.length : 0;
    if (count > 0 && (!bestScript || count > bestScript.count)) {
      bestScript = { code: pattern.code, count };
    }
  }

  if (bestScript && bestScript.count >= 2) {
    const meta = SUPPORTED_LANGUAGES[bestScript.code];
    return {
      code: meta.code,
      name: meta.name,
      nativeName: meta.nativeName,
      bcp47: meta.bcp47,
      isMixed: hasLatinWords,
      source: 'script',
    };
  }

  // 4. Detect transliterated / mixed Indian-English phrasing (Tanglish, Hinglish, etc.)
  for (const signal of TRANSLITERATION_SIGNALS) {
    const matches = trimmed.match(new RegExp(signal.regex.source, 'gi'));
    if (matches && matches.length >= 2) {
      const meta = SUPPORTED_LANGUAGES[signal.code];
      return {
        code: meta.code,
        name: meta.name,
        nativeName: meta.nativeName,
        bcp47: meta.bcp47,
        isMixed: true,
        source: 'transliteration',
      };
    }
  }

  // 5. Preserve session language for very short follow-up tokens like "INC-DEMO-1001" or "yes"
  const onlyIdOrShort = /^(INC|REP|HIST)-[A-Z]+-\d+$/.test(trimmed) || trimmed.split(/\s+/).length <= 2;
  if (onlyIdOrShort && sessionLanguage !== 'en') {
    const meta = SUPPORTED_LANGUAGES[sessionLanguage];
    return {
      code: meta.code,
      name: meta.name,
      nativeName: meta.nativeName,
      bcp47: meta.bcp47,
      isMixed: hasLatinWords,
      source: 'session_memory',
    };
  }

  // 6. Default to English for pure Latin technical text
  const enMeta = SUPPORTED_LANGUAGES.en;
  return {
    code: enMeta.code,
    name: enMeta.name,
    nativeName: enMeta.nativeName,
    bcp47: enMeta.bcp47,
    isMixed: false,
    source: 'default',
  };
}

const CODE_OMITTED_CUE: Record<ResolvedLanguageCode, string> = {
  en: 'I have included the code fix in the chat panel.',
  ta: 'code fix-ஐ chat panel-ல் கொடுத்துள்ளேன்.',
  hi: 'मैंने code fix को chat panel में दिखा दिया है।',
  te: 'code fix ను chat panel లో చూపించాను.',
  kn: 'code fix ಅನ್ನು chat panel ನಲ್ಲಿ ತೋರಿಸಿದ್ದೇನೆ.',
  ml: 'code fix chat panel-ൽ നൽകിയിട്ടുണ്ട്.',
};

/**
 * Prepares Markdown AI output for clear, natural multilingual TTS playback
 * without misreading code syntax, tables, or mutating technical identifiers.
 */
export function prepareTextForSpeech(markdown: string, language: ResolvedLanguageCode): string {
  if (!markdown || !markdown.trim()) return '';

  let text = markdown;

  // Replace fenced code blocks with a localized spoken cue so TTS doesn't read punctuation/braces
  text = text.replace(/```[\s\S]*?```/g, `\n${CODE_OMITTED_CUE[language]}\n`);

  // Strip Markdown table separator lines and pipe characters
  text = text.replace(/^\|?[\s:-]+\|[\s|:-]*$/gm, '');
  text = text.replace(/\|/g, ', ');

  // Remove markdown headings, bold/italic markers, links, and inline code backticks
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/\*\*(.*?)\*\*/g, '$1');
  text = text.replace(/\*(.*?)\*/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  text = text.replace(/^[-*+]\s+/gm, '');

  // Collapse excess whitespace and clamp length for snappy voice playback
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length > 900) {
    const sliced = text.slice(0, 900);
    const lastBoundary = Math.max(sliced.lastIndexOf('.'), sliced.lastIndexOf('।'), sliced.lastIndexOf('?'));
    text = lastBoundary > 250 ? sliced.slice(0, lastBoundary + 1) : `${sliced}...`;
  }

  return text;
}

/**
 * Sanitizes uploaded error logs or pasted log snippets before ingesting or passing to the LLM.
 */
export function sanitizeChatAttachment(rawText: string): {
  sanitizedText: string;
  redactedCount: number;
  lineCount: number;
} {
  const { redactedText, redactionCount } = redactSensitiveData(rawText);
  const safeText = sanitizeLogForLLM(redactedText, 16_000);
  const lineCount = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  return {
    sanitizedText: safeText,
    redactedCount: redactionCount,
    lineCount,
  };
}

/**
 * Extracts explicit Project Sentinel incident or repair identifiers from user text.
 */
export function extractEntityIdsFromText(text: string): {
  incidentIds: string[];
  repairIds: string[];
} {
  const incidentMatches = text.match(/\bINC-(?:DEMO|LIVE)-\d+\b/gi) ?? [];
  const repairMatches = text.match(/\bREP-(?:DEMO|LIVE)-\d+\b/gi) ?? [];
  return {
    incidentIds: Array.from(new Set(incidentMatches.map((id) => id.toUpperCase()))),
    repairIds: Array.from(new Set(repairMatches.map((id) => id.toUpperCase()))),
  };
}

/**
 * Builds strict multilingual prompt rules for Gemini so responses stay natural,
 * technically accurate, and consistent across all 6 languages + mixed input.
 */
export function buildMultilingualSystemPolicy(detected: DetectedLanguageResult): string {
  const meta = SUPPORTED_LANGUAGES[detected.code];
  if (detected.code === 'en') {
    return (
      'LANGUAGE POLICY: Respond in clear, natural English. ' +
      'Preserve exact technical terms (API, HTTP 500, CPU, RAM, database, server, stack trace, debugging, root cause, incident IDs).'
    );
  }
  return (
    `LANGUAGE POLICY: Respond naturally and grammatically in ${meta.name} (${meta.nativeName}) using ${meta.scriptName} script by default. ` +
    (detected.isMixed
      ? `The user used mixed ${meta.name}-English phrasing; respond primarily in natural ${meta.name} (${meta.scriptName} script) while keeping standard engineering terms clear. `
      : '') +
    `CRITICAL TECHNICAL TERMINOLOGY RULES: Keep standard engineering terms and identifiers in English (such as API, HTTP 500, CPU, RAM, database, server, latency, debugging, root cause, stack trace, incident IDs like INC-DEMO-1001, file paths, and code snippets) so technical accuracy is never distorted by literal translation. ` +
    `Explain complex technical concepts clearly in ${meta.name}. ` +
    `Do NOT randomly switch to another language mid-response.`
  );
}
