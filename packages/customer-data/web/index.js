// SPDX-License-Identifier: AGPL-3.0-or-later
// Customer data in the web workspace: the menu entries for accounts, contacts and contracts. The lists and forms are
// the generic ones of the workspace.

export default function register(kit) {
  kit.nav('account', { order: 20 });
  kit.nav('contact', { order: 30 });
  kit.nav('contract', { order: 40 });
}
