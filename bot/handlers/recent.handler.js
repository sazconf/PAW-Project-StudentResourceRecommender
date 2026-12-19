/**
 * /recent Telegram command handler (admin only)
 *
 * Retrieves the 5 most recently added learning resources using the existing
 * ResourceModel.findPage({ sort: 'newest', page: 1, limit: 5 }) method.
 * Rejects unauthorized chats without querying the database.
 */

const ResourceModel = require('../../models/resourceModel');
const { isAdminChat } = require('../../config/telegram');
const { sanitizeTelegramError } = require('../../services/telegram.service');

const UNAUTHORIZED_MESSAGE =
  'Access denied. This command is restricted to the SSR administrator.';
const RECENT_LIMIT = 5;

async function handleRecent(ctx) {
  const chatId = ctx?.chatId ?? ctx?.chat?.id ?? ctx?.message?.chat?.id;
  if (!isAdminChat(chatId)) {
    await ctx.reply({ text: UNAUTHORIZED_MESSAGE });
    return;
  }

  try {
    const result = await ResourceModel.findPage({
      sort: 'newest',
      page: 1,
      limit: RECENT_LIMIT
    });
    const rows = Array.isArray(result?.rows) ? result.rows : [];

    if (rows.length === 0) {
      await ctx.reply({ text: 'No learning resources are available in the catalogue yet.' });
      return;
    }

    const lines = [`Recent SSR Resources (latest ${rows.length}):`];
    rows.forEach((resource, index) => {
      const metadata = [
        resource.subject,
        resource.difficulty,
        resource.resource_type
      ].filter(Boolean).join(' | ');
      const header = `${index + 1}. [ID ${resource.id}] ${resource.title}`;
      lines.push(metadata ? `${header} — ${metadata}` : header);
      if (resource.url) {
        lines.push(`   ${resource.url}`);
      }
    });

    await ctx.reply({
      text: lines.join('\n'),
      link_preview_options: { is_disabled: true }
    });
  } catch (error) {
    console.error('Telegram /recent handler error:', sanitizeTelegramError(error));
    await ctx.reply({
      text: 'Unable to retrieve recent resources right now. Please try again later.'
    });
  }
}

module.exports = {
  handleRecent,
  UNAUTHORIZED_MESSAGE,
  RECENT_LIMIT
};
