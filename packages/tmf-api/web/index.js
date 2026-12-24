// SPDX-License-Identifier: AGPL-3.0-or-later
// TM Forum Open APIs in the web workspace: event subscriptions are made by systems through /hub, so only staff get a
// menu item. This only tidies the menu; who may read a subscription is up to the policies. Loaded by apps/web/app.js.

export default function register(kit) {
  kit.nav('tmf_hub', { order: 210, staffOnly: true });
}
