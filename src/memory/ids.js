// Ids for items, proposals and conversations: a one-letter prefix, the time in milliseconds as nine base-36 digits (so ids sort by age), and four
// random base-36 characters. Lower-case letters and digits only, so an id can be part of a collection name. Time and randomness are injected
// (tests), with the platform's own as the default. Four random characters are not a uniqueness guarantee: whoever stores an id checks that it
// is free (store.js does) - the ids just make a clash rare.

const defaultRandom = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296

export function createIds({ now = Date.now, random = defaultRandom } = {}) {
  const make = (prefix) => `${prefix}-${Math.floor(now()).toString(36).padStart(9, '0')}${Array.from({ length: 4 }, () => Math.floor(random() * 36).toString(36)).join('')}`
  return Object.freeze({ item: () => make('m'), proposal: () => make('p'), conversation: () => make('c') })
}
