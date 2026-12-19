/**
 * /start Telegram command handler
 *
 * Displays available commands and basic usage instructions without exposing
 * secrets, tokens, or configured administrator chat IDs.
 */

async function handleStart(ctx) {
  const message = [
    'Welcome to the Smart Student Resource Recommender (SSR) Bot.',
    '',
    'Available commands:',
    '/start - Show available commands and instructions',
    '/stats - View catalogue statistics (admin only)',
    '/recent - View the 5 most recently added resources (admin only)',
    '',
    'Note: Administrator commands require an authorized Telegram chat ID.'
  ].join('\n');

  await ctx.reply({ text: message });
}

module.exports = {
  handleStart
};
