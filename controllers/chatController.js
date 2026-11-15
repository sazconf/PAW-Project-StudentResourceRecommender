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
async function handleChat(req, res, next) {
  try {
    const { message, history } = req.body;
    const sanitizedHistory = sanitizeHistory(history);

    // ── Step 1: Guardrails — check safety and intent ──────────────────
    const guardrailResult = await checkSSRQuestion(message);

    if (!guardrailResult.allowed) {
      return res.status(400).json({
        success: false,
        reply: guardrailResult.reply,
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
        resources: []
      });
    }

    if (guardrailResult.directReply) {
      return res.json({
        success: true,
        reply: guardrailResult.directReply,
        resources: []
      });
    }

    // ── Step 2: Context retrieval from database (only when needed) ────
    const shouldFetchResources = guardrailResult.shouldFetchResources !== false;
    const contextResult = shouldFetchResources
      ? await getSSRContext(message)
      : { success: true, context: '', resources: [] };

    if (!contextResult.success) {
      return res.status(500).json({
        success: false,
        reply: 'We are experiencing a temporary issue retrieving resources. Please try again later.',
        resources: []
      });
    }

    // ── Step 3: Get system instruction ────────────────────────────────
    const systemInstruction = getSSRSystemInstruction();

    // ── Step 4: Generate Gemini response ──────────────────────────────
    let reply;
    try {
      reply = await generateGeminiResponse({
        message,
        systemInstruction,
        context: contextResult.context,
        history: sanitizedHistory
      });
    } catch (geminiError) {
      console.error('Chat controller — Gemini API error:', geminiError.message);
      return res.status(502).json({
        success: false,
        reply: 'The AI service is temporarily unavailable. Please try again later.',
        resources: []
      });
    }

    // ── Step 5: Return successful response ────────────────────────────
    return res.json({
      success: true,
      reply,
      resources: contextResult.resources
    });
  } catch (error) {
    // Unexpected errors — do not expose internals
    console.error('Chat controller — unexpected error:', error.message);
    return res.status(500).json({
      success: false,
      reply: 'An unexpected error occurred. Please try again later.',
      resources: []
    });
  }
}

module.exports = {
  handleChat
};
