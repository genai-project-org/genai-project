/**
 * AI Workspace pause switch (web).
 *
 * true   /chat and /connectors show the "back very soon" notice, sign-in lands
 *        on AI Studio, and the New Chat button and Connectors link are hidden.
 * false  Everything is back exactly as before.
 *
 * To bring the Workspace back: set this to false, set WORKSPACE_PAUSED=false in
 * deployments/.env.production (the API refuses Workspace messages while it is
 * true), flip apps/mobile/src/config/features.js the same way, and redeploy.
 */
export const WORKSPACE_PAUSED = true;

export const WORKSPACE_PAUSED_TITLE = 'AI Workspace is taking a short break';
export const WORKSPACE_PAUSED_MESSAGE =
  "We'll be back very soon, with more connectors and tools.";

/** Where a signed-in user lands. */
export const HOME_PATH = WORKSPACE_PAUSED ? '/studio' : '/chat';
