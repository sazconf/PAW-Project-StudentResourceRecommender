/**
 * Gemini API Configuration
 *
 * Initializes the Google Gemini SDK client using environment variables.
 * Exports a reusable configured client for use across the application.
 *
 * Required environment variables:
 *   GEMINI_API_KEY  — Your Google Gemini API key
 *   GEMINI_MODEL    — The Gemini model to use (e.g. gemini-3.5-flash-lite)
 */

const { GoogleGenAI } = require('@google/genai');

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_MODEL = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;

function getGeminiApiKey() {
  return process.env.GEMINI_API_KEY;
}

function getGeminiModel() {
  return process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
}

/**
 * Validate that the API key is present and non-empty.
 * Throws a descriptive error if the key is missing so the application
 * fails fast during startup rather than at request time.
 */
function validateConfig() {
  const apiKey = getGeminiApiKey();
  if (!apiKey || apiKey.trim() === '') {
    throw new Error(
      'GEMINI_API_KEY is not set. ' +
      'Please add a valid Gemini API key to your .env file. ' +
      'You can obtain one from https://aistudio.google.com/apikey'
    );
  }
}

/**
 * Create and return the configured GoogleGenAI client.
 * Validates the API key before initialization.
 *
 * @returns {{ ai: GoogleGenAI, model: string }}
 */
function createGeminiClient() {
  validateConfig();

  const apiKey = getGeminiApiKey();
  const model = getGeminiModel();
  const ai = new GoogleGenAI({ apiKey });

  return {
    ai,
    model
  };
}

module.exports = {
  createGeminiClient,
  validateConfig,
  getGeminiApiKey,
  getGeminiModel,
  GEMINI_MODEL
};
