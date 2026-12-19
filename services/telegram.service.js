/**
 * Telegram Service
 *
 * Manages the node-telegram-bot-api (v2) Bot/Api singleton, sanitizes error
 * messages to prevent token leakage, formats SSR notifications, and sends
 * administrator notifications safely without throwing into caller workflows.
 */

const { Bot, Api } = require('node-telegram-bot-api');
const {
  getTelegramBotToken,
  getTelegramChatId,
  isTelegramNotificationConfigured
} = require('../config/telegram');

let botInstance = null;
let pollingPromise = null;

/**
 * Redact the configured bot token or Telegram token patterns from error messages.
 *
 * @param {unknown} error
 * @returns {string}
 */
function sanitizeTelegramError(error) {
  let message =
    error && typeof error.message === 'string'
      ? error.message
      : String(error || 'Unknown Telegram error');

  const token = getTelegramBotToken();
  if (token) {
    message = message.split(token).join('[REDACTED_TOKEN]');
  }

  // Redact Telegram API URL bot token format (e.g., /bot123456:ABC-DEF/)
  message = message.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED_TOKEN]');
  return message;
}

/**
 * Create a new v2 Bot instance using the configured token.
 *
 * @returns {Bot}
 */
function createTelegramBot() {
  const token = getTelegramBotToken();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not set.');
  }
  return new Bot(token);
}

/**
 * Create a stateless v2 Api client for outbound notifications.
 *
 * @returns {Api}
 */
function createTelegramApi() {
  const token = getTelegramBotToken();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not set.');
  }
  return new Api(token);
}

function getBotInstance() {
  return botInstance;
}

function setBotInstance(instance, promise = null) {
  botInstance = instance;
  pollingPromise = promise;
}

function getPollingPromise() {
  return pollingPromise;
}

function resetBotInstance() {
  botInstance = null;
  pollingPromise = null;
}

async function stopTelegramBot() {
  const activeBot = botInstance;
  const activePromise = pollingPromise;
  botInstance = null;
  pollingPromise = null;

  if (!activeBot) {
    return;
  }

  try {
    if (typeof activeBot.stop === 'function') {
      activeBot.stop();
    }
    if (activePromise && typeof activePromise.catch === 'function') {
      await activePromise.catch(() => {});
    }
    if (typeof activeBot.close === 'function') {
      await activeBot.close();
    }
  } catch (error) {
    console.error('Telegram bot stop error:', sanitizeTelegramError(error));
  }
}

/**
 * Format a plain-text Telegram notification for a newly created SSR resource.
 *
 * @param {Object} resource
 * @returns {string}
 */
function formatResourceCreatedMessage(resource = {}) {
  const lines = ['New SSR Learning Resource Created'];

  if (resource.id !== undefined && resource.id !== null && String(resource.id).trim() !== '') {
    lines.push(`ID: ${resource.id}`);
  }
  if (resource.title) {
    lines.push(`Title: ${resource.title}`);
  }
  if (resource.subject) {
    lines.push(`Subject: ${resource.subject}`);
  }
  if (resource.difficulty) {
    lines.push(`Difficulty: ${resource.difficulty}`);
  }
  if (resource.resource_type) {
    lines.push(`Type: ${resource.resource_type}`);
  }
  if (resource.url) {
    lines.push(`URL: ${resource.url}`);
  }

  return lines.join('\n');
}

/**
 * Send a message to the configured administrator Telegram chat.
 * Uses the active Bot singleton API client when available, otherwise creates
 * a stateless Api client without starting polling.
 *
 * @param {string} text
 * @param {Object} [options]
 * @returns {Promise<{sent: boolean, skipped?: boolean, reason?: string, messageId?: number|null}>}
 */
async function sendAdminMessage(text, options = {}) {
  if (!isTelegramNotificationConfigured()) {
    return {
      sent: false,
      skipped: true,
      reason: 'Telegram is not configured.'
    };
  }

  const adminChatId = getTelegramChatId();
  const api = botInstance && botInstance.api ? botInstance.api : createTelegramApi();
  const result = await api.sendMessage({
    chat_id: adminChatId,
    text,
    link_preview_options: { is_disabled: true },
    ...options
  });

  return {
    sent: true,
    messageId: result && result.message_id !== undefined ? result.message_id : null
  };
}

/**
 * Notify the administrator that a learning resource was created.
 * Never throws so notification errors cannot undo or fail resource creation.
 *
 * @param {Object} resource
 * @returns {Promise<{sent: boolean, skipped?: boolean, error?: string, messageId?: number|null}>}
 */
async function notifyResourceCreated(resource) {
  try {
    const message = formatResourceCreatedMessage(resource);
    return await sendAdminMessage(message);
  } catch (error) {
    const safeMessage = sanitizeTelegramError(error);
    console.error('Telegram notification failed:', safeMessage);
    return {
      sent: false,
      error: safeMessage
    };
  }
}

module.exports = {
  sanitizeTelegramError,
  createTelegramBot,
  createTelegramApi,
  getBotInstance,
  setBotInstance,
  getPollingPromise,
  resetBotInstance,
  stopTelegramBot,
  formatResourceCreatedMessage,
  sendAdminMessage,
  notifyResourceCreated
};
