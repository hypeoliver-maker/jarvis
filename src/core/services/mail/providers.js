// Mail providers. A provider is the ONLY thing that knows how to talk to a mailbox; the store (store.js) and the UI do not.
//
//   MailMessage  = { id: string, from: string, subject: string, snippet: string, t: epoch ms, url?: string }
//   MailProvider = {
//     id, label,
//     available: boolean,            // false = a placeholder (the UI shows "coming soon" and never calls it)
//     unavailableReason?: string,
//     connect():    Promise<{ ok: true } | { ok: false, error: string }>,
//     disconnect(): Promise<void>,
//     fetchUnread(signal): Promise<{ unread: number, messages: MailMessage[] }>,   // newest first
//   }
//
// ---- Gmail: what the real provider will need (not built yet) -----------------------------------------------------------
//  - OAuth 2.0 (authorization-code + PKCE) with the READ-ONLY scope  https://www.googleapis.com/auth/gmail.readonly
//    (JARVIS never sends, deletes or labels mail). The user supplies their own Google Cloud OAuth client id: no secret ships in this app.
//  - Unread count: GET gmail/v1/users/me/labels/INBOX -> messagesUnread.
//  - Newest unread:  GET gmail/v1/users/me/messages?q=is:unread in:inbox&maxResults=10, then per message
//    GET .../messages/{id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject  (+ snippet). Bodies are never fetched.
//  - Tokens live in the platform store, never in exports; "disconnect" revokes them.
//  - Browser build: the token exchange needs a redirect URI, so the desktop shell (Tauri/Electron) is the natural home.

// A provider that only reports "not available": the seam where a real one plugs in.
const placeholder = (id, label) => ({
  id,
  label,
  available: false,
  unavailableReason: `${label} integration is not available yet.`,
  async connect() {
    return { ok: false, error: `${label} integration is not available yet.` }
  },
  async disconnect() {},
  async fetchUnread() {
    return { unread: 0, messages: [] }
  },
})

export const gmailProvider = placeholder('gmail', 'Gmail')

export const MAIL_PROVIDERS = [gmailProvider]

let sampleSeq = 0
/** A clearly labelled demo message, used by "Preview a notification" so the pop-up design can be seen before any mailbox is connected. */
export const sampleMessage = (now = Date.now()) => ({
  id: `sample-${++sampleSeq}`,
  from: 'Example Sender',
  subject: 'This is how a new-mail notification looks',
  snippet: 'Real notifications will show the sender, subject and the first line of an unread message.',
  t: now,
})
