// Server-rendered sign-in, access-denied, signed-out, and error pages in the JARC teal style.
// None of them load the ticket app or any browser records.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page({ title, heading, message, action = '', note = '' }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · JARC Tech Ticketing System</title><link rel="stylesheet" href="/style.css">
<style>
/* Centered in the whole viewport. The card is a <main>, so the app layout rules for main (sidebar offset and side padding) are reset here. */
body.auth-page{min-height:100vh;min-height:100dvh;margin:0;display:grid;place-items:center;background:linear-gradient(155deg,#068e94,#007d85);padding:24px}
body.auth-page main.auth-card{margin:0;max-width:none;background:#fff;border-radius:17px;padding:38px 36px;width:min(460px,100%);box-shadow:0 20px 50px #0b3f4433}
@media(max-width:720px){body.auth-page{padding:16px}body.auth-page main.auth-card{padding:28px 22px}}
.auth-brand{display:flex;align-items:center;gap:12px;font-size:22px;font-weight:750;color:#008d95;margin-bottom:26px}
.auth-brand .brandmark{background:#009fa7;color:#fff;width:42px;height:42px;font-size:24px;border-radius:13px}
.auth-brand small{display:block;font-size:11px;font-weight:400;color:#859297;margin-top:2px}
.auth-card h1{font-size:24px;letter-spacing:-.5px;margin:0 0 10px}
.auth-card .actions{margin-top:24px}
.auth-card .primary{display:inline-block;text-decoration:none}
.auth-note{font-size:11px;color:#8a9a9e;margin-top:18px}
</style></head>
<body class="auth-page"><main class="auth-card" role="main"><div class="auth-brand"><span class="brandmark">J</span><span>Jarc<small>JARC Tech Ticketing System</small></span></div>
<h1>${esc(heading)}</h1><p>${esc(message)}</p>${action ? `<div class="actions">${action}</div>` : ''}${note ? `<p class="auth-note">${esc(note)}</p>` : ''}</main></body></html>`;
}

// returnTo: an already validated request link (return-path.cjs), carried through sign-in so the person lands on it.
const signInButton = (label = 'Sign in with Microsoft', returnTo = null) => `<a class="primary" href="/auth/login${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}">${esc(label)}</a>`;

const DENIED = {
  'not-invited': 'Your Microsoft account signed in successfully, but it has not been given access to JARC Tech Ticketing System. Ask a JARC Tech Ticketing System administrator to invite you.',
  disabled: 'Your access to JARC Tech Ticketing System has been turned off. Contact a JARC Tech Ticketing System administrator if you need it restored.',
  guest: 'Guest accounts from other organizations cannot use JARC Tech Ticketing System. Sign in with your company account.',
  'wrong-tenant': 'This account belongs to a different organization. Sign in with your company account.',
  'missing-identity': 'Microsoft did not return a stable account identifier and work email, so access cannot be checked.',
  'personal-account': 'Personal Microsoft accounts cannot use JARC Tech Ticketing System. Sign in with your company account.',
  'account-conflict': 'Another JARC Tech Ticketing System account already uses this work email with a different Microsoft account. Ask a JARC Tech Ticketing System administrator to resolve it.'
};

const SIGN_IN_MESSAGE = {
  'invite-only': 'Use your company Microsoft account. Access is by invitation from a JARC Tech Ticketing System administrator.',
  'tenant-members': 'Use your company Microsoft account. Company members can sign in; a new account starts as a Requestor, and an Admin can assign other roles.'
};

const pages = {
  signIn: (accessPolicy = 'invite-only', returnTo = null) => page({ title: 'Sign in', heading: 'Sign in to JARC Tech Ticketing System', message: SIGN_IN_MESSAGE[accessPolicy] || SIGN_IN_MESSAGE['invite-only'], action: signInButton(undefined, returnTo), note: returnTo ? 'After you sign in, the request from your email opens. You can only see it if your account has access.' : '' }),
  denied: (reason, returnTo = null) => page({ title: 'Access not granted', heading: 'Access not granted', message: DENIED[reason] || DENIED['not-invited'], action: signInButton('Sign in with a different account', returnTo), note: 'No ticket data was opened.' }),
  signedOut: () => page({ title: 'Signed out', heading: 'You have signed out', message: 'Your JARC Tech Ticketing System session has ended.', action: signInButton('Sign in again') }),
  failed: (message, returnTo = null) => page({ title: 'Sign-in failed', heading: 'Sign-in could not be completed', message, action: signInButton('Try again', returnTo) }),
  notSetUp: () => page({ title: 'Sign-in not set up', heading: 'Sign-in is not set up yet', message: 'The JARC Tech Ticketing System database has not been prepared for sign-in. An administrator needs to complete the one-time setup.' }),
  tooMany: (returnTo = null) => page({ title: 'Too many attempts', heading: 'Too many sign-in attempts', message: 'Too many sign-in attempts came from this address. Wait a minute, then try again.', action: signInButton('Try again', returnTo) }),
  unavailable: (returnTo = null) => page({ title: 'Sign-in unavailable', heading: 'Sign-in is temporarily unavailable', message: 'JARC Tech Ticketing System could not reach Microsoft sign-in. Please try again in a few minutes.', action: signInButton('Try again', returnTo) })
};

module.exports = { pages };
