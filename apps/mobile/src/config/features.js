/**
 * AI Workspace pause switch (mobile). Mirrors apps/web/src/config/features.js.
 *
 * true   The AI Workspace and Connectors screens show the "back very soon"
 *        notice, the app opens on AI Studio, and the New Chat button and
 *        Connectors menu item are hidden.
 * false  Everything is back exactly as before.
 *
 * The server refuses Workspace messages on its own while WORKSPACE_PAUSED=true
 * is set there, so builds made before this switch show the same notice as an
 * error when a message is sent.
 */
export const WORKSPACE_PAUSED = true;

export const WORKSPACE_PAUSED_TITLE = 'AI Workspace is taking a short break';
export const WORKSPACE_PAUSED_MESSAGE =
  "We'll be back very soon, with more connectors and tools.";
