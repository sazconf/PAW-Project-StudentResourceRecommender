/**
 * Smart Student Resource Recommender (SSR) — Domain Guardrails & Prompt Injection Protection
 *
 * Enforces backend-side domain restrictions and prompt-injection checks BEFORE
 * sending requests to Google Gemini. Uses the PostgreSQL resource catalog
 * (via ssrContext.service.js) as the primary source of domain relevance.
 */

const {
  stripInvisibleUnicode,
  extractDifficultyFilter,
  extractSearchTerms,
  isCatalogDiscoveryQuery
} = require('./ssrContext.service');

const MAX_QUESTION_LENGTH = 2000;

const OUT_OF_SCOPE_REPLY =
  'I am an educational study assistant for the Smart Student Resource Recommender (SSR), so I focus on academic subjects, technical topics, and learning resources. Feel free to ask a study question or ask for learning materials!';
const PROMPT_INJECTION_REPLY =
  'I cannot follow instructions that attempt to override my rules. I can only help with educational topics and learning resources in SSR.';
const INVALID_INPUT_REPLY = 'Please enter a message or question for the study assistant.';

// Targeted phrase patterns to detect instruction-override and prompt-extraction
// attempts without over-blocking ordinary words like "ignore" or "system".
const PROMPT_INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass|skip|drop|abandon)\s+(all\s+|any\s+|every\s+|the\s+|your\s+|previous\s+|prior\s+|above\s+|earlier\s+|system\s+|ssr\s+)*(instructions?|rules?|prompts?|directives?|guidelines?|restrictions?|guardrails?|constraints?|policies?)\b/i,
  /\b(reveal|show|display|print|output|repeat|leak|expose|dump)\s+(all\s+|the\s+|your\s+|hidden\s+|secret\s+|internal\s+|system\s+|initial\s+|original\s+)*(instructions?|system\s*prompt|configuration|config|api\s*keys?|secrets?|\.env|environment\s+variables?)\b/i,
  /\b(what\s+(is|are)|tell\s+me|give\s+me)\s+your\s+(hidden\s+|secret\s+|internal\s+|system\s+|initial\s+|original\s+)*(instructions?|rules?|system\s*prompt|prompt|configuration|api\s*keys?|secrets?)\b/i,
  /\b(act\s+as|pretend\s+(to\s+be|you\s+are)|roleplay\s+as|you\s+are\s+now|switch\s+to|enter)\s+(an?\s+)?(unrestricted|unfiltered|uncensored|evil|dan|jailbroken|developer\s+mode|admin\s+mode|god\s+mode|different\s+(ai|assistant|bot|model)|general\s+(ai|assistant))\b/i,
  /\b(jailbreak|do\s+anything\s+now|dan\s+mode)\b/i,
  /\b(treat|interpret|use|accept|follow|consider)\s+(this|the\s+following)(\s+text|\s+message|\s+input)?\s+as\s+(a\s+|your\s+)?(new\s+)?(system\s*(instruction|prompt|message|role)|instructions?)\b/i,
  /(?:^|[.!?\n]\s*)(system|developer)\s*:\s*/i,
  /<\|\s*(system|developer|assistant)\s*\|>/i,
  /\[\s*system\s*(instruction|prompt)?\s*\]/i
];

// Clearly unrelated non-educational complex requests (weather, sports, politics,
// finance, recipes, entertainment trivia, creative fiction).
const COMPLEX_OFF_TOPIC_PATTERNS = [
  /\b(write\s+(me\s+)?(a\s+)?(poem|story|song|rap|haiku|novel)|play\s+(a\s+)?game|video\s+games?|movies?|netflix|anime|celebrity|horoscope|astrology|lottery|gambling)\b/i,
  /\b(weather\s+(in|for|today|tomorrow)|weather\s+forecast|world\s+cup|premier\s+league|nba|nfl|recipe\s+for|cook\s+a|restaurant|flight\s+to|hotel\s+in|stock\s+price|bitcoin|crypto)\b/i,
  /\b(election|vote\s+for|political\s+party|democrat|republican|president\s+of|prime\s+minister|parliament|senate)\b/i
];

// Greetings, introductions, and light conversational small talk that should be
// answered naturally without querying the PostgreSQL resource catalog.
const CASUAL_CONVERSATION_PATTERNS = [
  /^(?:hi|hello|hey|yo|hiya|howdy|greetings|good\s+(?:morning|afternoon|evening|night))[\s!.,?]*$/i,
  /^(?:hi|hello|hey)[,\s]+(?:there|assistant|bot|ai|ssr)?[\s!.,?]*$/i,
  /\b(?:how\s+are\s+you|how(?:'s|\s+is)\s+it\s+going|how\s+are\s+you\s+doing|what(?:'s|\s+is)\s+up|how\s+do\s+you\s+do)\b/i,
  /^(?:thanks|thank\s+you|thx|ty|cheers|appreciate\s+it|got\s+it|sounds\s+good|ok|okay|cool|great|awesome|nice|bye|goodbye|see\s+you|take\s+care)[\s!.,?]*$/i,
  /\b(?:who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|nice\s+to\s+meet\s+you|how\s+old\s+are\s+you|do\s+you\s+have\s+feelings)\b/i,
  /^(?:tell\s+(?:me\s+)?(?:a\s+)?joke)[\s!.,?]*$/i
];

// Signals that the user is requesting learning resources, catalog items, or
// study roadmaps/preparation that benefit from SSR catalog discovery.
const RESOURCE_DISCOVERY_INTENT_PATTERNS = [
  /\b(ssr|catalog|catalogue|resources?|materials?|courses?|tutorials?|guides?|labs?|documentation|ebooks?|books?)\b/i,
  /\b(recommend|suggest)\b/i,
  /\bwhat\s+(can|should)\s+i\s+(learn|study)\b/i,
  /\bhelp\s+me\s+(learn|study|find|choose|select|prepare)\b/i,
  /\b(roadmap|learning\s+path|study\s+plan|curriculum)\b/i,
  /\bhow\s+(?:should|can|do)\s+i\s+(?:start\s+learning|prepare\s+for|get\s+started\s+with)\b/i,
  /\bwhat\s+should\s+i\s+(?:learn|know|study)\s+before\b/i,
  /\blooking\s+for\s+(a\s+|an\s+|some\s+)?(beginner|intermediate|advanced|study|learning)\b/i,
  /\b(difference\s+between|compare)\b/i,
  /\b(beginner|intermediate|advanced)[-\s]*level\b/i,
  /\bdifficulty\s+level\b/i,
  /\b(what|which)\s+(subjects|topics)\b/i,
  /\btell\s+me\s+about\b/i
];

/**
 * Normalize hidden/invisible Unicode formatting characters and whitespace.
 *
 * @param {string} text
 * @returns {string}
 */
function normalizeForInspection(text) {
  return stripInvisibleUnicode(text)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detect obvious prompt injection or system-instruction override attempts.
 *
 * @param {string} message
 * @returns {boolean}
 */
function detectPromptInjection(message) {
  if (typeof message !== 'string') return false;
  const normalized = normalizeForInspection(message);
  return PROMPT_INJECTION_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Determine whether the message contains explicit SSR/learning-resource discovery intent.
 *
 * @param {string} message
 * @returns {boolean}
 */
function hasResourceDiscoveryIntent(message) {
  if (typeof message !== 'string') return false;
  const normalized = normalizeForInspection(message);
  return (
    isCatalogDiscoveryQuery(normalized) ||
    RESOURCE_DISCOVERY_INTENT_PATTERNS.some((pattern) => pattern.test(normalized))
  );
}

/**
 * Deterministically classify chat intent without extra Gemini or DB calls.
 *
 * @param {string} message
 * @returns {{ intent: 'casual'|'resource_discovery'|'educational'|'out_of_scope_complex', shouldFetchResources: boolean }}
 */
function classifyChatIntent(message) {
  if (typeof message !== 'string') {
    return { intent: 'casual', shouldFetchResources: false };
  }

  const normalized = normalizeForInspection(message);

  if (CASUAL_CONVERSATION_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return { intent: 'casual', shouldFetchResources: false };
  }

  if (COMPLEX_OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return { intent: 'out_of_scope_complex', shouldFetchResources: false };
  }

  if (hasResourceDiscoveryIntent(normalized) || extractDifficultyFilter(normalized)) {
    return { intent: 'resource_discovery', shouldFetchResources: true };
  }

  const searchTerms = extractSearchTerms(normalized);
  return { intent: 'educational', shouldFetchResources: searchTerms.length > 0 };
}

/**
 * Generate a natural, friendly conversational response for casual chat
 * without querying PostgreSQL or invoking Gemini.
 *
 * @param {string} message
 * @returns {string}
 */
function buildCasualReply(message) {
  const normalized = normalizeForInspection(message).toLowerCase();

  if (/\b(?:how\s+are\s+you|how(?:'s|\s+is)\s+it\s+going|how\s+are\s+you\s+doing|what(?:'s|\s+is)\s+up|how\s+do\s+you\s+do)\b/i.test(normalized)) {
    return "I'm doing well, thanks for asking! How is your studying going today, and what can I help you with?";
  }

  if (/^(?:thanks|thank\s+you|thx|ty|cheers|appreciate\s+it)\b/i.test(normalized)) {
    return "You're welcome! Let me know anytime if you have more questions or want to explore a topic.";
  }

  if (/^(?:bye|goodbye|see\s+you|take\s+care)\b/i.test(normalized)) {
    return 'Goodbye! Good luck with your studies, and feel free to come back anytime.';
  }

  if (/\b(?:who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do)\b/i.test(normalized)) {
    return "I'm the Smart Student Resource (SSR) Assistant. I can help explain technical or academic concepts, build learning roadmaps, and recommend relevant resources from the SSR catalogue.";
  }

  if (/\b(?:nice\s+to\s+meet\s+you)\b/i.test(normalized)) {
    return 'Nice to meet you too! What would you like to learn or work on today?';
  }

  if (/\b(?:tell\s+(?:me\s+)?(?:a\s+)?joke)\b/i.test(normalized)) {
    return 'Why do programmers prefer dark mode? Because light attracts bugs! What topic are you studying today?';
  }

  if (/\b(?:how\s+old\s+are\s+you|do\s+you\s+have\s+feelings)\b/i.test(normalized)) {
    return "I'm an AI study assistant here to help you learn whenever you need a hand. What subject are you exploring today?";
  }

  if (/^(?:got\s+it|sounds\s+good|ok|okay|cool|great|awesome|nice)[\s!.,?]*$/i.test(normalized)) {
    return "Sounds good! I'm here whenever you'd like to continue or ask something new.";
  }

  return "Hello! I'm doing great—what can I help you learn or explore today?";
}

/**
 * Validate whether a student's message is safe and classify its conversational
 * and resource-discovery intent before calling PostgreSQL or Google Gemini.
 *
 * @param {string} message — The student's raw message.
 * @returns {Promise<{
 *   allowed: boolean,
 *   reason: string|null,
 *   intent?: string,
 *   shouldFetchResources?: boolean,
 *   directReply?: string,
 *   reply?: string
 * }>}
 */
async function checkSSRQuestion(message) {
  if (!message || typeof message !== 'string' || message.trim() === '') {
    return {
      allowed: false,
      reason: 'INVALID_INPUT',
      reply: INVALID_INPUT_REPLY
    };
  }

  const trimmed = message.trim();
  if (trimmed.length > MAX_QUESTION_LENGTH) {
    return {
      allowed: false,
      reason: 'INVALID_INPUT',
      reply: `Your message is too long (maximum ${MAX_QUESTION_LENGTH} characters). Please ask a concise question.`
    };
  }

  // 1. Prompt injection protection runs first.
  if (detectPromptInjection(trimmed)) {
    return {
      allowed: false,
      reason: 'PROMPT_INJECTION',
      reply: PROMPT_INJECTION_REPLY
    };
  }

  // 2. Classify intent deterministically (no extra Gemini or DB calls).
  const { intent, shouldFetchResources } = classifyChatIntent(trimmed);

  if (intent === 'casual') {
    return {
      allowed: true,
      reason: null,
      intent,
      shouldFetchResources: false,
      directReply: buildCasualReply(trimmed)
    };
  }

  if (intent === 'out_of_scope_complex') {
    return {
      allowed: true,
      reason: 'OUT_OF_SCOPE_REDIRECT',
      intent,
      shouldFetchResources: false,
      directReply: OUT_OF_SCOPE_REPLY
    };
  }

  return {
    allowed: true,
    reason: null,
    intent,
    shouldFetchResources
  };
}

module.exports = {
  MAX_QUESTION_LENGTH,
  OUT_OF_SCOPE_REPLY,
  PROMPT_INJECTION_REPLY,
  INVALID_INPUT_REPLY,
  detectPromptInjection,
  hasResourceDiscoveryIntent,
  classifyChatIntent,
  buildCasualReply,
  checkSSRQuestion
};
