// Built-in OAuth client used when the user has not configured their own.
//
// The maintainer fills these in with the public, verified Google Cloud
// "Desktop app" OAuth client so end users can connect without creating a
// Google Cloud project of their own. See README "For maintainers".
//
// Google treats Desktop-app clients as public clients: the client ID is not
// a secret, and Google documents that a Desktop client's "secret" cannot be
// kept confidential once shipped. PKCE protects the flow either way. Leave
// the secret empty if your client works without it.
//
// Users can always override both with YT_MCP_CLIENT_ID / YT_MCP_CLIENT_SECRET
// or a config.json file (see README).
export const DEFAULT_CLIENT_ID = '';
export const DEFAULT_CLIENT_SECRET = '';
