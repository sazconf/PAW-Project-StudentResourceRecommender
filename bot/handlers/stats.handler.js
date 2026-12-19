/**
 * /stats Telegram command handler (admin only)
 *
 * Retrieves live catalogue statistics using the existing ResourceModel.getStats()
 * method. Rejects unauthorized chats without querying the database or exposing
 * sensitive data.
 */

const ResourceModel = require('../../models/resourceModel');
const { isAdminChat } = require('../../config/telegram');
const { sanitizeTelegramError } = require('../../services/telegram.service');

const UNAUTHORIZED_MESSAGE =
  'Access denied. This command is restricted to the SSR administrator.';

async function handleStats(ctx) {
  const chatId = ctx?.chatId ?? ctx?.chat?.id ?? ctx?.message?.chat?.id;
  if (!isAdminChat(chatId)) {
    await ctx.reply({ text: UNAUTHORIZED_MESSAGE });
    return;
  }

  try {
    const stats = await ResourceModel.getStats();
    const message = [
      'SSR Catalogue Statistics',
      `Total resources: ${stats.total}`,
      `Assessed (approved): ${stats.assessed}`,
      `Unassessed: ${stats.unassessed}`
    ].join('\n');

    await ctx.reply({ text: message });
  } catch (error) {
    console.error('Telegram /stats handler error:', sanitizeTelegramError(error));
    await ctx.reply({
      text: 'Unable to retrieve catalogue statistics right now. Please try again later.'
    });
  }
}

module.exports = {
  handleStats,
  UNAUTHORIZED_MESSAGE
};
