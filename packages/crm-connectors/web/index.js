// SPDX-License-Identifier: AGPL-3.0-or-later
// CRM connectors in the web workspace: "Sync now" and "New push token" on a connector page, for administrators.
// Loaded by apps/web/app.js when this module is loaded.

export default function register(kit) {
  const { h, api, toast, rerender, hasRole } = kit;
  kit.nav('crm_connector', { order: 200, staffOnly: true });

  // T36: a reference field to accounts or contacts can also search the CRMs and take a record over.
  for (const table of ['account', 'contact']) {
    kit.refSearch(table, async (text) => {
      const r = await api('GET', `/api/connectors/lookup?${new URLSearchParams({ table, q: text })}`);
      if (r.failed.length) toast(`Could not search ${r.failed.join(', ')}`);
      return r.results.map((x) => ({
        name: x.name || x.external_id,
        detail: [x.email, x.existing ? `already in Servry` : `from ${x.crm}`].filter(Boolean).join(' · '),
        pick: async () =>
          x.existing ?? (await api('POST', `/api/connectors/${encodeURIComponent(x.connector)}/import`, { table, q: text, external_id: x.external_id })).id,
      }));
    });
  }
  kit.actions('crm_connector', (row, run, result) => {
    if (!hasRole('admin')) return [];
    const buttons = [];
    if (row.kind === 'json_rest') {
      buttons.push(
        run('Sync now', async () => {
          const r = await api('POST', `/api/connectors/${row.id}/sync`);
          toast(`Done: ${r.created} created, ${r.updated} updated`);
          rerender();
        }),
      );
    }
    buttons.push(
      run('New push token', async () => {
        const r = await api('POST', `/api/connectors/${row.id}/push-token`);
        result.replaceChildren(
          h(
            'div',
            { class: 'card notice' },
            h('strong', {}, 'Push token: '),
            h('code', {}, r.token),
            h('p', { class: 'small' }, `${r.note} The CRM posts to ${location.origin}/api/connectors/${row.id}/push with the header Authorization: Bearer <token>.`),
          ),
        );
      }),
    );
    return buttons;
  });
}
