// HISAB — Customers page (Parties agent).
// Thin wrapper: the shared parties renderer owns all behaviour.
import { renderPartyPage, createPartyConfig } from './parties-common.js';

const CONFIG = createPartyConfig('customers');

export async function render(root, ctx) {
  return renderPartyPage(root, ctx, CONFIG);
}
