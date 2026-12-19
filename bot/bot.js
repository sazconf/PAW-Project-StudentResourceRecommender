/**
 * Telegram Bot Entrypoint (Long Polling)
 *
 * Registers SSR command handlers on the node-telegram-bot-api (v2) Bot
 * instance and ensures Long Polling starts at most once inside the main
 * application startup flow (never during test module imports).
 */

const { isTelegramConfigured } = require('../config/telegram');
const {
  createTelegramBot,
  getBotInstance,
  setBotInstance,
  stopTelegramBot,
  sanitizeTelegramError
} = require('../services/telegram.service');
const { handleStart } = require('./handlers/start.handler');
const { handleStats } = require('./handlers/stats.handler');
const { handleRecent } = require('./handlers/recent.handler');

function registerCommandHandlers(bot) {
  bot.command('start', handleStart);
  bot.command('stats', handleStats);
  bot.command('recent', handleRecent);

  if (typeof bot.catch === 'function') {
    bot.catch((error) => {
      console.error('Telegram bot error:', sanitizeTelegramError(error));
    });
  }
}

/**
 * Start the Telegram bot with Long Polling exactly once.
 * Skips starting when NODE_ENV === 'test' unless allowInTest is true.
 *
 * @param {Object} [options]
 * @param {boolean} [options.allowInTest=false]
 * @returns {Object|null}
 */
function startTelegramBot({ allowInTest = false } = {}) {
  const existingBot = getBotInstance();
  if (existingBot) {
    return existingBot;
  }

  if (process.env.NODE_ENV === 'test' && !allowInTest) {
    return null;
  }

  if (!isTelegramConfigured()) {
    console.warn('Telegram bot disabled: TELEGRAM_BOT_TOKEN is not set.');
    return null;
  }

  const bot = createTelegramBot();
  registerCommandHandlers(bot);

  const pollingPromise = Promise.resolve()
    .then(() => bot.startPolling())
    .catch((error) => {
      console.error('Telegram polling error:', sanitizeTelegramError(error));
    });

  setBotInstance(bot, pollingPromise);
  console.log('Telegram bot started with Long Polling.');
  return bot;
}

module.exports = {
  registerCommandHandlers,
  startTelegramBot,
  stopTelegramBot
};
