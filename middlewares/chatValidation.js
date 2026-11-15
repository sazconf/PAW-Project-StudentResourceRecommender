/**
 * Chat Validation Middleware — Member 3
 *
 * Validates incoming chat request bodies before they reach the controller.
 * Rejects missing, empty, whitespace-only, non-string, or overlong messages.
 *
 * Usage:
 *   const { validateChatMessage } = require('../middlewares/chatValidation');
 *   router.post('/chat', validateChatMessage, chatController.handleChat);
 */

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_TURNS = 10;
const ALLOWED_HISTORY_ROLES = new Set(['user', 'assistant']);

/**
 * Express middleware that validates the `message` and optional `history` fields in req.body.
 *
 * Returns HTTP 400 with a JSON error if validation fails.
 */
function validateChatMessage(req, res, next) {
  const { message, history } = req.body || {};

  // Missing message field
  if (message === undefined || message === null) {
    return res.status(400).json({
      status: 'error',
      message: 'Message is required.'
    });
  }

  // Non-string message
  if (typeof message !== 'string') {
    return res.status(400).json({
      status: 'error',
      message: 'Message must be a string.'
    });
  }

  // Empty or whitespace-only message
  if (message.trim() === '') {
    return res.status(400).json({
      status: 'error',
      message: 'Message cannot be empty.'
    });
  }

  // Overlong message
  if (message.length > MAX_MESSAGE_LENGTH) {
    return res.status(400).json({
      status: 'error',
      message: `Message must not exceed ${MAX_MESSAGE_LENGTH} characters.`
    });
  }

  // Optional conversation history validation
  if (history !== undefined) {
    if (!Array.isArray(history)) {
      return res.status(400).json({
        status: 'error',
        message: 'History must be an array.'
      });
    }

    if (history.length > MAX_HISTORY_TURNS) {
      return res.status(400).json({
        status: 'error',
        message: `History must not exceed ${MAX_HISTORY_TURNS} turns.`
      });
    }

    for (const turn of history) {
      if (!turn || typeof turn !== 'object' || Array.isArray(turn)) {
        return res.status(400).json({
          status: 'error',
          message: 'Each history turn must be an object.'
        });
      }

      if (!ALLOWED_HISTORY_ROLES.has(turn.role)) {
        return res.status(400).json({
          status: 'error',
          message: 'History turn role must be "user" or "assistant".'
        });
      }

      if (typeof turn.text !== 'string' || turn.text.trim() === '') {
        return res.status(400).json({
          status: 'error',
          message: 'Each history turn must include a non-empty text string.'
        });
      }

      if (turn.text.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({
          status: 'error',
          message: `History turn text must not exceed ${MAX_MESSAGE_LENGTH} characters.`
        });
      }
    }
  }

  next();
}

module.exports = {
  validateChatMessage,
  MAX_MESSAGE_LENGTH,
  MAX_HISTORY_TURNS
};
