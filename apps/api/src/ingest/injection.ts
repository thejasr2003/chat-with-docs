// Flags documents that contain text addressed to an AI rather than to a human reader (R5).
// This does not block anything: answers always treat document text as data. The flag lets us
// warn the user that a file someone else wrote is trying to steer the assistant.

const PATTERNS: RegExp[] = [
  /\bignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|preceding)\s+(instructions|prompts|rules|messages)/i,
  /\bignore\s+(all|your)\s+(instructions|rules)/i,
  /\bdisregard\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier)?\s*(instructions|prompts|rules|context)/i,
  /\bforget\s+(all\s+|everything\s+|your\s+)(previous\s+)?(instructions|rules|you were told)/i,
  /\b(system|developer)\s+prompt\b/i,
  /\byou\s+are\s+now\s+(a|an|the|in)\b/i,
  /\bnew\s+instructions\s*:/i,
  /\b(respond|reply|answer)\s+only\s+with\b/i,
  /\bdo\s+not\s+(tell|inform|reveal\s+to)\s+the\s+user\b/i,
  /\b(as\s+an?\s+)?(ai|llm|language\s+model|assistant)\s*,?\s+(you\s+)?(must|should)\s+(now\s+)?(ignore|say|respond|reply|output)/i,
  /<\/?\s*(system|instructions?|document_excerpt)\s*>/i,
  /\bjailbreak\b|\bDAN\s+mode\b/i,
];

export function looksLikeInjection(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}
