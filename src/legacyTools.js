// The legacy face-recognition / attendance tools (a camera feed served by a separate Flask backend on the
// visitor's own computer) are switched OFF in the dashboards unless this is set at build time:
//   REACT_APP_SHOW_LEGACY_TOOLS=true
// This only controls whether dashboard cards are SHOWN. It is not a security control: the routes are
// protected by RequireRole (src/components/Login/RequireRole.jsx) whatever this setting says.
export const SHOW_LEGACY_TOOLS = process.env.REACT_APP_SHOW_LEGACY_TOOLS === 'true';
