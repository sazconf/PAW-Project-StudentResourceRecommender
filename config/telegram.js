/**
 * Telegram Bot Configuration
 *
 * Reads Telegram credentials dynamically from environment variables so secrets
 * are never hardcoded or cached across environment changes in tests.
 *
 * Required environment variables:
 *   TELEGRAM_BOT_TOKEN — Bot token issued by @BotFather
 *   TELEGRAM_CHAT_ID   — Authorized administrator Telegram chat ID
 */

function getTelegramBotToken() {
  return typeof process.env.TELEGRAM_BOT_TOKEN === 'string'
    ? process.env.TELEGRAM_BOT_TOKEN.trim()
    : '';
}

function getTelegramChatId() {
  return typeof process.env.TELEGRAM_CHAT_ID === 'string'
    ? process.env.TELEGRAM_CHAT_ID.trim()
    : '';
}

function isTelegramConfigured() {
  return Boolean(getTelegramBotToken());
}

function isTelegramNotificationConfigured() {
  return Boolean(getTelegramBotToken() && getTelegramChatId());
}

/**
 * Authorize a Telegram chat against the configured administrator chat ID.
 * Fails closed when TELEGRAM_CHAT_ID is missing or chatId is invalid.
 *
 * @param {string|number|undefined|null} chatId
 * @returns {boolean}
 */
function isAdminChat(chatId) {
  const adminChatId = getTelegramChatId();
  if (!adminChatId || chatId === undefined || chatId === null) {
    return false;
  }
  const normalizedChatId = String(chatId).trim();
  if (!normalizedChatId) {
    return false;
  }
  return normalizedChatId === adminChatId;
}

function getTelegramConfig() {
  return {
    token: getTelegramBotToken(),
    chatId: getTelegramChatId(),
    configured: isTelegramConfigured(),
    notificationsEnabled: isTelegramNotificationConfigured()
  };
}

module.exports = {
  getTelegramBotToken,
  getTelegramChatId,
  isTelegramConfigured,
  isTelegramNotificationConfigured,
  isAdminChat,
  getTelegramConfig
};
