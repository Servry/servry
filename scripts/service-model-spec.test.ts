// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks spec/service-model/v1 against itself and against docs/11-service-model.md (task T38).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { RESERVED_TABLES } from '../packages/core/src/schema.ts';

const root = new URL('../', import.meta.url);
const dir = new URL('spec/service-model/v1/', root);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
const doc = readFileSync(new URL('docs/11-service-model.md', root), 'utf8');

const classes = read('classes.json');
const relations = read('relation-types.json');
const schemes = read('identifier-schemes.json');
const VERSION = classes.version;
const ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;

/** The rows of the first Markdown table after a heading. */
function tableAfter(heading: string): string[][] {
  const start = doc.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `heading '${heading}' in docs/11`);
  const rows: string[][] = [];
  let inTable = false;
  for (const line of doc.slice(start + heading.length + 2).split('\n')) {
    if (line.startsWith('|')) {
      inTable = true;
      const cells = line.slice(1, -1).split('|').map((c) => c.trim());
      if (!/^-+$/.test(cells[0])) rows.push(cells);
    } else if (inTable) break;
    else if (line.startsWith('#')) break;
  }
  return rows.slice(1); // without the header row
}
const names = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

test('every file is valid JSON with the same specification version', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 5);
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  for (const f of files) {
    const j = read(f);
    assert.equal(j.version ?? j['x-servry-version'], VERSION, f);
  }
  for (const f of ['classes.json', 'relation-types.json', 'identifier-schemes.json']) {
    assert.equal(read(f).specification, 'servry-service-model', f);
    assert.equal(Object.keys(read(f))[1], 'specification', `${f} starts with the specification`);
  }
});

test('the classes match the document', () => {
  const inDoc = ['Business layer', 'Design layer', 'Technical layer', 'Resource layer']
    .flatMap((h) => tableAfter(`### ${h}`).map((r) => ({ name: names(r[0])[0], parent: names(r[1])[0] ?? null, abstract: r.length === 4 && r[2] === 'yes', layer: h.split(' ')[0].toLowerCase() })));
  assert.deepEqual(classes.classes.map((c: any) => c.name).sort(), inDoc.map((c) => c.name).sort());
  for (const d of inDoc) {
    const c = classes.classes.find((x: any) => x.name === d.name);
    assert.equal(c.layer, d.layer, `${d.name} layer`);
    assert.equal(c.parent, d.parent, `${d.name} parent`);
    assert.equal(c.abstract, d.abstract, `${d.name} abstract`);
  }
});

test('every class is well formed', () => {
  const byName = new Map(classes.classes.map((c: any) => [c.name, c]));
  const schemeNames = new Set(schemes.schemes.map((s: any) => s.name));
  for (const c of classes.classes) {
    assert.match(c.name, ID);
    assert.ok(classes.layers.includes(c.layer), `${c.name} layer`);
    if (c.parent) {
      const p: any = byName.get(c.parent);
      assert.ok(p, `${c.name}: parent ${c.parent} exists`);
      assert.equal(p.layer, c.layer, `${c.name}: parent in the same layer`);
    }
    assert.ok([null, 'Service', 'PhysicalResource', 'LogicalResource'].includes(c.tmf_type), `${c.name} tmf_type`);
    if (['business', 'technical'].includes(c.layer) && c.name !== 'ci_group') assert.equal(c.tmf_type, 'Service', `${c.name} tmf_type`);
    for (const rule of c.identification) {
      assert.ok(Array.isArray(rule) && rule.length > 0, `${c.name} identification rule`);
      for (const s of rule) assert.ok(schemeNames.has(s), `${c.name}: scheme ${s} exists`);
    }
  }
});

const ALLOWED = new Set(['type', 'properties', 'enum', 'format', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'description', 'items', 'required']);
function checkKeywords(schema: any, where: string): void {
  for (const [k, v] of Object.entries(schema)) {
    assert.ok(ALLOWED.has(k), `${where}: keyword '${k}' is not allowed`);
    if (k === 'properties') for (const [p, s] of Object.entries(v as object)) checkKeywords(s, `${where}.${p}`);
    if (k === 'items') checkKeywords(v, `${where}[]`);
  }
}

test('attribute schemas use only allowed keywords and match the document', () => {
  const expected = new Map<string, Set<string>>();
  for (const [cls, attrs] of tableAfter('### Attributes per class')) {
    for (const c of names(cls)) {
      const set = expected.get(c) ?? new Set();
      for (const a of names(attrs.replace(/\([^)]*\)/g, ''))) set.add(a);
      expected.set(c, set);
    }
  }
  assert.ok(expected.size > 5);
  for (const c of classes.classes) {
    checkKeywords(c.attribute_schema, c.name);
    assert.equal(c.attribute_schema.type, 'object');
    assert.deepEqual(Object.keys(c.attribute_schema.properties).sort(), [...(expected.get(c.name) ?? [])].sort(), `${c.name} attributes`);
  }
  assert.deepEqual(classes.classes.find((c: any) => c.name === 'server').identification,
    [['serial_number'], ['cloud_resource_id'], ['fqdn']], 'identification example in docs/11');
});

test('the relation types match the document', () => {
  const rows = tableAfter('## Relation types (version 1)');
  assert.deepEqual(relations.relation_types.map((r: any) => r.name).sort(), rows.map((r) => names(r[0])[0]).sort());
  const classNames = new Set(classes.classes.map((c: any) => c.name));
  for (const [type, , reads, inverse, impact, limit] of rows) {
    const r = relations.relation_types.find((x: any) => x.name === names(type)[0]);
    assert.equal(r.label, reads);
    assert.equal(r.inverse_label, inverse);
    assert.equal(r.impact, names(impact)[0]);
    assert.equal(r.max_per_from, limit === 'one per from' ? 1 : null, `${r.name} limit`);
    for (const p of r.allowed ?? []) {
      for (const c of [p.from, p.to]) assert.ok(c === '*' || classNames.has(c), `${r.name}: class ${c} exists`);
    }
  }
});

test('the identifier schemes match the document', () => {
  const inDoc = tableAfter('## Identifier schemes (version 1)').flatMap((r) => names(r[0]));
  assert.deepEqual(schemes.schemes.map((s: any) => s.name).sort(), inDoc.sort());
  for (const s of schemes.schemes) assert.match(s.name, /^[a-z][a-z0-9_]*$/);
});

test('the exchange schemas are JSON Schema 2020-12 and match the table fields', () => {
  for (const [file, heading] of [['configuration-item.schema.json', '### `configuration_item`'], ['relation.schema.json', '### `ci_relation`']]) {
    const s = read(file);
    assert.equal(s.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(s.type, 'object');
    const fields = tableAfter(heading).flatMap((r) => names(r[0]));
    for (const f of fields) assert.ok(f in s.properties, `${file}: field ${f}`);
    for (const r of s.required) assert.ok(r in s.properties, `${file}: required ${r}`);
  }
});

test('the reserved table names in docs/11 are the ones the schema registry reserves', () => {
  const line = doc.split('\n').find((l) => l.includes('reserved table names'));
  assert.ok(line);
  assert.deepEqual(names(line).sort(), Object.keys(RESERVED_TABLES).sort());
});
