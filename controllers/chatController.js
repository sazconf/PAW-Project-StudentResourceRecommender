/**
 * Chat Controller — Member 3
 *
 * Handles POST /api/chat requests by orchestrating Member 1 and Member 2 services:
 *   1. Guardrails check  (Member 2 — ssrGuardrails.service.js)
 *   2. Context retrieval  (Member 2 — ssrContext.service.js)
 *   3. System instruction (Member 2 — ssrSystemInstruction.js)
 *   4. Gemini response    (Member 1 — gemini.service.js)
 *
 * Usage:
 *   const { handleChat } = require('../controllers/chatController');
 *   router.post('/chat', validateChatMessage, handleChat);
 */

const {
  checkSSRQuestion,
  detectPromptInjection,
  PROMPT_INJECTION_REPLY
} = require('../services/ssrGuardrails.service');
const { getSSRContext } = require('../services/ssrContext.service');
const { getSSRSystemInstruction } = require('../config/ssrSystemInstruction');
const { generateGeminiResponse } = require('../services/gemini.service');

const MAX_HISTORY_TURNS = 10;

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter(
      (turn) =>
        turn &&
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.text === 'string' &&
        turn.text.trim() !== ''
    )
    .slice(-MAX_HISTORY_TURNS)
    .map((turn) => ({
      role: turn.role,
      text: turn.text.trim()
    }));
}

/**
 * POST /api/chat
 *
 * Request body: { "message": "...", "history": [...] }
 *
 * Successful response:
 * {
 *   "success": true,
 *   "reply": "...",
 *   "resources": [...]
 * }
 *
 * @param {import('express').Request}  req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripUrlsOutsideCode(segment, exactUrls, stripAllUrls = false) {
  let cleaned = segment;

  // Convert Markdown links [Label](https://...) to readable label text outside code blocks.
  cleaned = cleaned.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, '$1');

  // Remove standalone URL metadata lines (e.g. "URL: https://...", "- Link: https://...", "- https://...").
  cleaned = cleaned.replace(
    /^[ \t]*(?:[-*•]\s*)?(?:\*{0,2}(?:url|link|resource link)\*{0,2}\s*:\s*)?https?:\/\/\S+[ \t]*$/gim,
    ''
  );

  // Strip exact recommended resource URLs if Gemini repeated them inline outside code blocks.
  for (const url of exactUrls) {
    if (!url) continue;
    const escaped = escapeRegExp(url);
    cleaned = cleaned.replace(new RegExp(`\\s*\\(${escaped}\\)`, 'g'), '');
    cleaned = cleaned.replace(
      new RegExp(`(?:^|\\s)(?:url|link)\\s*:\\s*${escaped}`, 'gi'),
      ''
    );
    cleaned = cleaned.replace(new RegExp(escaped, 'g'), '');
  }

  if (stripAllUrls) {
    cleaned = cleaned.replace(/\s*\(https?:\/\/[^)\s]+\)/gi, '');
    cleaned = cleaned.replace(/https?:\/\/[^\s)<>]+/gi, '');
  }

  return cleaned;
}

function cleanReplyForCardPresentation(reply, recommendedResources = []) {
  if (typeof reply !== 'string' || !reply) {
    return typeof reply === 'string' ? reply : '';
  }

  const exactUrls = Array.isArray(recommendedResources)
    ? recommendedResources
        .map((r) => (r && typeof r.url === 'string' ? r.url.trim() : ''))
        .filter((u) => /^https?:\/\//i.test(u))
    : [];
  const stripAllUrls = exactUrls.length === 0;

  // Preserve fenced code blocks and inline backtick code spans untouched.
  const parts = reply.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const transformed = parts
    .map((part, index) => {
      if (index % 2 === 1) {
        return part;
      }
      return stripUrlsOutsideCode(part, exactUrls, stripAllUrls);
    })
    .join('');

  return transformed
    .replace(/^[ \t]*(?:[-*•]\s*)?(?:\*{0,2}(?:url|link|resource link)\*{0,2}\s*:)[ \t]*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function handleChat(req, res, next) {
  try {
    const { message, history } = req.body;
    const sanitizedHistory = sanitizeHistory(history);

    // ── Step 1: Guardrails — check safety and strict SSR intent ───────
    const guardrailResult = await checkSSRQuestion(message, sanitizedHistory);

    if (!guardrailResult.allowed) {
      return res.status(400).json({
        success: false,
        reply: guardrailResult.reply,
        recommendedResources: [],
        resources: []
      });
    }

    if (
      typeof detectPromptInjection === 'function' &&
      sanitizedHistory.some((turn) => turn.role === 'user' && detectPromptInjection(turn.text))
    ) {
      return res.status(400).json({
        success: false,
        reply:
          PROMPT_INJECTION_REPLY ||
          'I cannot follow instructions that attempt to override my rules.',
        recommendedResources: [],
        resources: []
      });
    }

    // ── Step 2: Context retrieval from backend database / app context ─
    const shouldFetchResources = guardrailResult.shouldFetchResources !== false;
    const contextResult =
      shouldFetchResources || guardrailResult.intent === 'app_help'
        ? await getSSRContext(message, {
            intent: guardrailResult.intent,
            history: sanitizedHistory
          })
        : { success: true, context: '', resources: [], recommendedResources: [] };

    if (!contextResult.success) {
      return res.status(500).json({
        success: false,
        reply: 'We are experiencing a temporary issue retrieving resources. Please try again later.',
        recommendedResources: [],
        resources: []
      });
    }

    // ── Step 3: Get system instruction ────────────────────────────────
    const systemInstruction = getSSRSystemInstruction();

    // ── Step 4: Generate Gemini response (low temperature for grounding) ─
    let reply;
    try {
      reply = await generateGeminiResponse({
        message,
        systemInstruction,
        context: contextResult.context,
        history: sanitizedHistory,
        temperature: 0.2
      });
    } catch (geminiError) {
      console.error('Chat controller — Gemini API error:', geminiError.message);
      const errorType = geminiError && geminiError.type ? geminiError.type : 'API_ERROR';
      if (errorType === 'CONFIGURATION_ERROR') {
        return res.status(503).json({
          success: false,
          errorType: 'CONFIGURATION_ERROR',
          reply: 'The AI service is not configured yet. Please contact the administrator.',
          recommendedResources: [],
          resources: []
        });
      }
      if (errorType === 'RATE_LIMIT_ERROR') {
        return res.status(502).json({
          success: false,
          errorType: 'RATE_LIMIT_ERROR',
          reply: 'The AI service quota or rate limit has been reached. Please try again later.',
          recommendedResources: [],
          resources: []
        });
      }
      if (errorType === 'TIMEOUT_ERROR' || geminiError?.status === 504) {
        return res.status(504).json({
          success: false,
          errorType: 'TIMEOUT_ERROR',
          reply: 'The AI service took too long to respond. Please try again later.',
          recommendedResources: [],
          resources: []
        });
      }
      return res.status(502).json({
        success: false,
        errorType,
        reply: 'The AI service is temporarily unavailable. Please try again later.',
        recommendedResources: [],
        resources: []
      });
    }

    // ── Step 5: Return successful response ────────────────────────────
    const recommendedResources = Array.isArray(contextResult.recommendedResources)
      ? contextResult.recommendedResources
      : Array.isArray(contextResult.resources)
        ? contextResult.resources
        : [];
    const cleanedReply = cleanReplyForCardPresentation(reply, recommendedResources);

    return res.json({
      success: true,
      reply: cleanedReply,
      recommendedResources,
      resources: recommendedResources
    });
  } catch (error) {
    // Unexpected errors — do not expose internals
    console.error('Chat controller — unexpected error:', error.message);
    return res.status(500).json({
      success: false,
      reply: 'An unexpected error occurred. Please try again later.',
      recommendedResources: [],
      resources: []
    });
  }
}

module.exports = {
  handleChat,
  cleanReplyForCardPresentation
};
