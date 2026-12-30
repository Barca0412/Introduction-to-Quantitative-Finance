// Whether the hosted endpoint asks everybody to sign in. Set by the build once the Agent runs
// with FPR_AUTH_MODE=required (VITE_AUTH_REQUIRED=1): the connect steps then say that each
// client opens the sign-in page by itself, instead of "no sign-in". Unset, the page is as before.
// The site has no sign-in of its own: AI clients sign in through OAuth by themselves, and there
// are no personal keys to copy (decided 12-25).
const env = import.meta.env || {}
export const AUTH = { required: env.VITE_AUTH_REQUIRED === '1' }
/** The message key to show: its signed-in version once sign-in is required, where there is one. */
export const authKey = key => (AUTH.required ? 'agent.auth.' + key.replace(/^agent\./, '') : key)
