// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESERVED_TABLES, SchemaRegistry } from '../src/index.ts';

const def = (name: string) => ({ name, label: name, fields: [{ name: 'title', type: 'string' as const }] });

test('modules other than the owner cannot define a reserved table', () => {
  for (const name of Object.keys(RESERVED_TABLES)) {
    const schema = new SchemaRegistry();
    assert.throws(() => schema.define(def(name), 'case-management'),
      (e: Error) => e.message.includes(`'${name}' is reserved`) && e.message.includes("module 'case-management'"));
    assert.throws(() => schema.get(name), /Unknown table/);
  }
});

test('the owning module can define a reserved table', () => {
  const schema = new SchemaRegistry();
  schema.define(def('location'), 'core');
  for (const name of ['configuration_item', 'ci_class', 'ci_relation', 'ci_relation_type', 'ci_identifier', 'ci_data_source']) {
    schema.define(def(name), 'cmdb');
  }
  assert.throws(() => new SchemaRegistry().define(def('location'), 'cmdb'), /reserved for module 'core'/);
});

test('the reserved names match the service model specification', () => {
  assert.deepEqual(Object.keys(RESERVED_TABLES).sort(),
    ['ci_class', 'ci_data_source', 'ci_identifier', 'ci_relation', 'ci_relation_type', 'configuration_item', 'location']);
});
