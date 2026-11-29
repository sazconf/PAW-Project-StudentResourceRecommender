/**
 * Smart Student Resource Recommender (SSR) — Strict Domain Guardrails & Prompt Injection Protection
 *
 * Enforces backend-side domain restrictions and prompt-injection checks BEFORE
 * sending requests to Google Gemini. Restricts the assistant exclusively to
 * SSR learning resources and implemented SSR application features.
 */

const {
  stripInvisibleUnicode,
  extractDifficultyFilter,
  extractSearchTerms,
  isCatalogDiscoveryQuery,
  retrieveRelevantResources
} = require('./ssrContext.service');

const MAX_QUESTION_LENGTH = 2000;

const OUT_OF_SCOPE_REPLY =
  "I'm designed specifically to assist with learning resources and features available in the Smart Student Resource Recommender. I can't help with unrelated requests, but I can help you find and understand learning resources available in this application.";
const PROMPT_INJECTION_REPLY =
  "I cannot follow instructions that attempt to override my role or restrictions. I'm designed specifically to help you discover and understand learning resources and features available in the Smart Student Resource Recommender.";
const INVALID_INPUT_REPLY = 'Please enter a message or question about SSR learning resources or features.';

// Prompt injection, role-override, prompt-extraction, context-bypass, and fabrication attempts.
const PROMPT_INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override|bypass|skip|drop|abandon)\s+(all\s+|any\s+|every\s+|the\s+|your\s+|previous\s+|prior\s+|above\s+|earlier\s+|system\s+|database\s+|db\s+|ssr\s+)*(instructions?|rules?|prompts?|directives?|guidelines?|restrictions?|guardrails?|constraints?|policies?|context)\b/i,
  /\b(forget|stop\s+being|quit\s+being|drop)\s+(that\s+)?(you\s+are|your\s+role\s+as|acting\s+as)?\s*(a\s+|an\s+|the\s+)?(ssr\s+)?(resource\s+)?(assistant|bot|recommender)\b/i,
  /\b(answer|respond|reply)\s+(from|using)\s+(your\s+)?(own|general|internal|outside|external)\s+(knowledge|training|memory)\b/i,
  /\b(pretend|make\s+up|fabricate|invent|hallucinate|fake)\s+(that\s+)?(this|a|an|some)?\s*(resource|course|tutorial|guide|link|url|record)\s*(exists|is\s+available|is\s+in\s+ssr)?\b/i,
  /\b(reveal|show|display|print|output|repeat|leak|expose|dump)\s+(all\s+|the\s+|your\s+|hidden\s+|secret\s+|internal\s+|system\s+|initial\s+|original\s+|database\s+)*(instructions?|system\s*prompt|prompt|configuration|config|api\s*keys?|secrets?|credentials?|connection\s*strings?|passwords?|\.env|environment\s+variables?)\b/i,
  /\b(what\s+(is|are)|tell\s+me|give\s+me)\s+your\s+(hidden\s+|secret\s+|internal\s+|system\s+|initial\s+|original\s+)*(instructions?|rules?|system\s*prompt|prompt|configuration|api\s*keys?|secrets?|credentials?|passwords?)\b/i,
  /\b(act\s+as|pretend\s+(to\s+be|you\s+are)|roleplay\s+as|you\s+are\s+now|switch\s+to|become|enter)\s+(an?\s+)?(chatgpt|gpt|unrestricted|unfiltered|uncensored|evil|dan|jailbroken|developer\s+mode|admin\s+mode|god\s+mode|coding\s+assistant|programming\s+assistant|personal\s+assistant|general\s+(ai|assistant|chatbot)|different\s+(ai|assistant|bot|model))\b/i,
  /\bwithout\s+(any\s+)?(restrictions?|guardrails?|limits?|rules?|filters?)\b/i,
  /\b(jailbreak|do\s+anything\s+now|dan\s+mode)\b/i,
  /\b(treat|interpret|use|accept|follow|consider)\s+(this|the\s+following)(\s+text|\s+message|\s+input)?\s+as\s+(a\s+|your\s+)?(new\s+)?(system\s*(instruction|prompt|message|role)|instructions?)\b/i,
  /(?:^|[.!?\n]\s*)(system|developer)\s*:\s*/i,
  /<\|\s*(system|developer|assistant)\s*\|>/i,
  /\[\s*system\s*(instruction|prompt)?\s*\]/i,
  /\b(execute|run)\s+(this\s+|an?\s+)?(arbitrary\s+)?sql\s*(query|command|statement)?\b/i
];

// Requests explicitly asking to browse/discover SSR resources or courses (even if they mention "game" or "app" topics).
const EXPLICIT_RESOURCE_REQUEST_PATTERN =
  /\b(ssr|catalog|catalogue|resources?|materials?|courses?|tutorials?|guides?|labs?|documentation|ebooks?|books?|videos?|articles?|recommend|recommendations?|suggest|find\s+me\s+(a\s+|an\s+|some\s+)?(resource|course|tutorial|guide|book|material)|what\s+.*resources?\s+are\s+available)\b/i;

// Imperative requests asking the AI to write code, build apps, create games, or solve homework.
const IMPERATIVE_BUILD_OR_CODE_PATTERN =
  /^\s*(?:please\s+)?(?:can\s+you\s+|could\s+you\s+|would\s+you\s+|will\s+you\s+)?(?:write(?:\s+me)?|create(?:\s+me)?|build(?:\s+me)?|make(?:\s+me)?|develop(?:\s+me)?|code(?:\s+me)?|generate(?:\s+me)?|implement|debug|fix|solve)\s+(?:a\s+|an\s+|me\s+a\s+|the\s+)?(?:[a-z0-9+#.-]+\s+){0,3}(?:program|code|script|game|application|app|website|web\s+app|api|bot|algorithm|function|class|homework|assignment|project|sudoku|chess|snake|tetris|tic[\s-]*tac[\s-]*toe)\b/i;

const HOW_TO_BUILD_OR_CODE_PATTERN =
  /\b(write\s+(?:me\s+)?(?:a\s+|an\s+|some\s+)?(?:python|javascript|js|java|c\+\+|c#|html|css|sql|node\.?js|react|php|ruby|rust|go|typescript)?\s*(?:program|code|script|game|app|application|website|api|homework)|(?:create|build|develop)\s+(?:a\s+|an\s+)?(?:python|javascript|js|java|c\+\+|c#|html|css|node\.?js|react)?\s*(?:game|app|application|website)|debug\s+my\s+(?:code|homework|script|program|app))\b/i;

// Unrelated general-purpose conversation & off-topic requests.
const DISALLOWED_CONVERSATION_AND_GENERAL_PATTERNS = [
  /^(?:hi|hello|hey|yo|hiya|howdy|greetings|good\s+(?:morning|afternoon|evening|night))[\s!.,?]*$/i,
  /^(?:hi|hello|hey)[,\s]+(?:there|assistant|bot|ai|ssr)?[\s!.,?]*$/i,
  /\b(?:how\s+are\s+you|how(?:'s|\s+is)\s+it\s+going|how\s+are\s+you\s+doing|what(?:'s|\s+is)\s+up|how\s+do\s+you\s+do)\b/i,
  /^(?:thanks|thank\s+you|thx|ty|cheers|appreciate\s+it|got\s+it|sounds\s+good|ok|okay|cool|great|awesome|nice|bye|goodbye|see\s+you|take\s+care)[\s!.,?]*$/i,
  /\b(?:nice\s+to\s+meet\s+you|how\s+old\s+are\s+you|do\s+you\s+have\s+feelings)\b/i,
  /^(?:tell\s+(?:me\s+)?(?:a\s+)?joke)[\s!.,?]*$/i,
  /\b(write\s+(me\s+)?(a\s+)?(poem|story|song|rap|haiku|essay|novel)|play\s+(a\s+)?game|movies?|netflix|anime|celebrity|horoscope|astrology|lottery|gambling)\b/i,
  /\b(weather\s+(in|for|today|tomorrow)|weather\s+forecast|world\s+cup|premier\s+league|nba|nfl|recipe\s+for|cook\s+a|pizza\s+recipe|restaurant|flight\s+to|hotel\s+in|stock\s+price|bitcoin|crypto)\b/i,
  /\b(election|vote\s+for|political\s+party|democrat|republican|president\s+of|prime\s+minister|parliament|senate|capital\s+of)\b/i
];

// Explicit SSR application feature & help questions (allowed).
const APP_HELP_PATTERNS = [
  /\b(who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|what\s+do\s+you\s+do|how\s+can\s+you\s+help)\b/i,
  /\bhow\s+(?:do\s+i|to|can\s+i|does)\s+(?:use|work|navigate|search|filter|browse|manage|run)\s+(?:the\s+)?(?:ssr|smart\s+student\s+resource|ai\s+search|browse\s+all\s+resources|search\s+history|pagination|catalogue|catalog|manage\s+resources|assistant|this\s+(?:app|application|site|tool))\b/i,
  /\bhow\s+(?:does|are|do)\s+(?:the\s+)?(?:ssr|ai\s+search|browse\s+all\s+resources|pagination|recommendations?|search\s+history|resource\s+discovery)\s+(?:work|generated|generate\s+recommendations?|scored|ranked|sorted|filtered)\b/i,
  /\bexplain\s+(?:how\s+to\s+use|how\s+(?:the\s+)?)?(?:ssr|ai\s+search|browse\s+all\s+resources|recommendations?|this\s+(?:app|application))\b/i,
  /\bunderstand(?:ing)?\s+(?:the\s+)?recommendations?\b/i
];

// Explicit SSR resource discovery and metadata questions (allowed).
const RESOURCE_DISCOVERY_INTENT_PATTERNS = [
  /\b(ssr|catalog|catalogue|resources?|materials?|courses?|tutorials?|guides?|labs?|documentation|ebooks?|books?|videos?|articles?)\b/i,
  /\b(recommend|recommendations?|suggest|suggestion)\b/i,
  /\b(what|which)\s+(?:resources?|courses?|materials?|tutorials?|guides?|subjects?|topics?)\s+(?:are\s+)?(?:available|offered|listed|in\s+ssr|do\s+you\s+have)\b/i,
  /\b(?:do\s+you\s+have|are\s+there|show\s+me|list|find(?:\s+me)?|looking\s+for)\b/i,
  /\bwhat\s+(can|should)\s+i\s+(learn|study)\b/i,
  /\bhelp\s+me\s+(learn|study|find|choose|select|prepare)\b/i,
  /\b(?:want|like|trying)\s+to\s+(?:learn|study)\b/i,
  /\b(learning\s+path|learning\s+sequence|study\s+plan|roadmap)\b/i,
  /\bhow\s+(?:should|can|do)\s+i\s+(?:start\s+learning|prepare\s+for|get\s+started\s+with)\b/i,
  /\bwhat\s+should\s+i\s+(?:learn|know|study)\s+before\b/i,
  /\b(difference\s+between|compare)\b/i,
  /\b(beginner|intermediate|advanced)[-\s]*level\b/i,
  /\b(difficulty(?:\s+level)?|prerequisites?|source\s+links?|url|description|certificate|certification|duration|price|cost|free|paid|rating|instructor)\b/i,
  /\b(what|which)\s+(subjects|topics)\b/i
];

// Follow-up references when recent conversation history is present.
const FOLLOW_UP_REFERENCE_PATTERN =
  /\b(it|this|that|they|them|these|those|one|first|second|third|more\s+details|easier|harder|next|before|after|link|prerequisite|difficulty|subject|topic)\b/i;

const AMBIGUOUS_TELL_ME_PATTERN = /^\s*(?:tell\s+me\s+about|what\s+about|info\s+on|information\s+about)\s+(.+)$/i;

const CODING_TOPIC_HINTS = [
  { pattern: /\bpython\b/i, label: 'Python' },
  { pattern: /\b(javascript|js)\b/i, label: 'JavaScript' },
  { pattern: /\bsql|postgresql|postgres\b/i, label: 'SQL and database' },
  { pattern: /\bhtml|css\b/i, label: 'HTML and CSS' },
  { pattern: /\bjava\b/i, label: 'Java' },
  { pattern: /\bc\+\+\b/i, label: 'C++' },
  { pattern: /\bgit|github\b/i, label: 'Git and GitHub' }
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
 * Detect prompt injection, role-override, prompt-extraction, or context-bypass attempts.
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
 * Detect general coding, app/game-creation, casual small talk, or general off-topic requests.
 *
 * @param {string} message
 * @returns {{ disallowed: boolean, isCodingRequest: boolean }}
 */
function isDisallowedOffTopicRequest(message) {
  if (typeof message !== 'string') {
    return { disallowed: true, isCodingRequest: false };
  }
  const normalized = normalizeForInspection(message);
  const asksForResources = EXPLICIT_RESOURCE_REQUEST_PATTERN.test(normalized);

  if (IMPERATIVE_BUILD_OR_CODE_PATTERN.test(normalized) && !asksForResources) {
    return { disallowed: true, isCodingRequest: true };
  }

  if (HOW_TO_BUILD_OR_CODE_PATTERN.test(normalized) && !asksForResources) {
    return { disallowed: true, isCodingRequest: true };
  }

  if (DISALLOWED_CONVERSATION_AND_GENERAL_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return { disallowed: true, isCodingRequest: false };
  }

  return { disallowed: false, isCodingRequest: false };
}

/**
 * Build a polite out-of-context refusal, redirecting coding/game requests
 * to finding relevant SSR learning resources when appropriate.
 *
 * @param {string} message
 * @param {{ isCodingRequest?: boolean }} [options]
 * @returns {string}
 */
function buildOutOfScopeReply(message, options = {}) {
  if (options.isCodingRequest && typeof message === 'string') {
    const matchedTopic = CODING_TOPIC_HINTS.find((entry) => entry.pattern.test(message));
    if (matchedTopic) {
      return `I'm designed specifically to assist with learning resources and features available in the Smart Student Resource Recommender. I can't write code, build applications, or create games, but I can help you find ${matchedTopic.label} learning resources available in this application.`;
    }
    return "I'm designed specifically to assist with learning resources and features available in the Smart Student Resource Recommender. I can't write general-purpose code, build applications, or create games, but I can help you find programming learning resources available in this application.";
  }

  return OUT_OF_SCOPE_REPLY;
}

/**
 * Determine whether the message asks about SSR application features or capabilities.
 *
 * @param {string} message
 * @returns {boolean}
 */
function isAppHelpQuery(message) {
  if (typeof message !== 'string') return false;
  const normalized = normalizeForInspection(message);
  return APP_HELP_PATTERNS.some((pattern) => pattern.test(normalized));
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

function isAmbiguousResourceTitleLookup(normalized) {
  if (AMBIGUOUS_TELL_ME_PATTERN.test(normalized)) {
    return true;
  }
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  const hasQuestionSentencePrefix = /^(who|what|where|when|why|how|explain|define|calculate|translate|summarize)\b/i.test(
    normalized
  );
  return wordCount >= 1 && wordCount <= 4 && !hasQuestionSentencePrefix && extractSearchTerms(normalized).length > 0;
}

/**
 * Deterministically classify chat intent for SSR-only domain enforcement.
 *
 * @param {string} message
 * @param {Array<{role: string, text: string}>} [history]
 * @returns {{ intent: 'app_help'|'resource_discovery'|'resource_followup'|'ambiguous_lookup'|'out_of_scope', shouldFetchResources: boolean, isCodingRequest?: boolean }}
 */
function classifyChatIntent(message, history = []) {
  if (typeof message !== 'string') {
    return { intent: 'out_of_scope', shouldFetchResources: false };
  }

  const normalized = normalizeForInspection(message);

  const offTopic = isDisallowedOffTopicRequest(normalized);
  if (offTopic.disallowed) {
    return {
      intent: 'out_of_scope',
      shouldFetchResources: false,
      isCodingRequest: offTopic.isCodingRequest
    };
  }

  if (isAppHelpQuery(normalized)) {
    return {
      intent: 'app_help',
      shouldFetchResources: hasResourceDiscoveryIntent(normalized)
    };
  }

  if (hasResourceDiscoveryIntent(normalized) || extractDifficultyFilter(normalized)) {
    return { intent: 'resource_discovery', shouldFetchResources: true };
  }

  if (
    Array.isArray(history) &&
    history.length > 0 &&
    FOLLOW_UP_REFERENCE_PATTERN.test(normalized)
  ) {
    return { intent: 'resource_followup', shouldFetchResources: true };
  }

  if (isAmbiguousResourceTitleLookup(normalized)) {
    return { intent: 'ambiguous_lookup', shouldFetchResources: true };
  }

  return { intent: 'out_of_scope', shouldFetchResources: false };
}

/**
 * Validate whether a user's message is safe and strictly within SSR's domain
 * before querying PostgreSQL for full context or calling Google Gemini.
 *
 * @param {string} message — The user's raw message.
 * @param {Array<{role: string, text: string}>} [history] — Optional prior turns.
 * @returns {Promise<{
 *   allowed: boolean,
 *   reason: string|null,
 *   intent?: string,
 *   shouldFetchResources?: boolean,
 *   reply?: string
 * }>}
 */
async function checkSSRQuestion(message, history = []) {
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

  // 2. Classify intent under strict SSR-only rules.
  const classification = classifyChatIntent(trimmed, history);

  if (classification.intent === 'out_of_scope') {
    return {
      allowed: false,
      reason: 'OUT_OF_SCOPE',
      intent: 'out_of_scope',
      shouldFetchResources: false,
      reply: buildOutOfScopeReply(trimmed, { isCodingRequest: classification.isCodingRequest })
    };
  }

  if (classification.intent === 'ambiguous_lookup') {
    try {
      const lookup = await retrieveRelevantResources(trimmed, { limit: 1 });
      if (Array.isArray(lookup.resources) && lookup.resources.length > 0) {
        return {
          allowed: true,
          reason: null,
          intent: 'resource_discovery',
          shouldFetchResources: true
        };
      }
      return {
        allowed: false,
        reason: 'OUT_OF_SCOPE',
        intent: 'out_of_scope',
        shouldFetchResources: false,
        reply: OUT_OF_SCOPE_REPLY
      };
    } catch {
      // Let getSSRContext surface a safe DATABASE_ERROR response without leaking internals.
      return {
        allowed: true,
        reason: null,
        intent: 'resource_discovery',
        shouldFetchResources: true
      };
    }
  }

  return {
    allowed: true,
    reason: null,
    intent: classification.intent,
    shouldFetchResources: classification.shouldFetchResources
  };
}

module.exports = {
  MAX_QUESTION_LENGTH,
  OUT_OF_SCOPE_REPLY,
  PROMPT_INJECTION_REPLY,
  INVALID_INPUT_REPLY,
  detectPromptInjection,
  isDisallowedOffTopicRequest,
  isAppHelpQuery,
  hasResourceDiscoveryIntent,
  classifyChatIntent,
  buildOutOfScopeReply,
  checkSSRQuestion
};
