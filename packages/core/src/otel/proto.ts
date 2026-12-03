// SPDX-License-Identifier: AGPL-3.0-or-later
// Kleine protobuf-encoder voor OTLP (http/protobuf), zonder afhankelijkheden.
//
// We bouwen één model in de vorm van OTLP/JSON (lowerCamelCase, hex-id's, enums als getal, 64-bit getallen als
// decimale string). Dat model gaat ongewijzigd naar JSON (http/json) of via onderstaande schema's naar
// protobuf (http/protobuf). De veldnummers komen uit opentelemetry-proto v1 (collector/*/v1, common, resource,
// trace, metrics en logs).

type Scalar =
  | 'string'
  | 'bool'
  | 'int64'
  | 'uint32'
  | 'enum'
  | 'double'
  | 'fixed64'
  | 'sfixed64'
  | 'fixed32'
  | 'hex'
  | 'packedFixed64'
  | 'packedDouble';

export interface Field {
  /** Veldnummer in het .proto-bestand. */
  n: number;
  /** Scalair type, of een functie die het schema van het bericht geeft (functie, omdat schema's naar elkaar verwijzen). */
  t: Scalar | (() => Schema);
  /** Herhaald veld (repeated) met berichten of strings. Herhaalde getallen zijn 'packed*'. */
  r?: boolean;
}

export type Schema = Record<string, Field>;

// ---------------------------------------------------------------------------------------------------------
// Schema's (opentelemetry-proto v1)

const AnyValue: Schema = {};
const ArrayValue: Schema = { values: { n: 1, t: () => AnyValue, r: true } };
const KeyValue: Schema = { key: { n: 1, t: 'string' }, value: { n: 2, t: () => AnyValue } };
const KeyValueList: Schema = { values: { n: 1, t: () => KeyValue, r: true } };
Object.assign(AnyValue, {
  stringValue: { n: 1, t: 'string' },
  boolValue: { n: 2, t: 'bool' },
  intValue: { n: 3, t: 'int64' },
  doubleValue: { n: 4, t: 'double' },
  arrayValue: { n: 5, t: () => ArrayValue },
  kvlistValue: { n: 6, t: () => KeyValueList },
  bytesValue: { n: 7, t: 'hex' },
} satisfies Schema);

const attrs: Field = { n: 0, t: () => KeyValue, r: true };
const withN = (f: Field, n: number): Field => ({ ...f, n });

const InstrumentationScope: Schema = { name: { n: 1, t: 'string' }, version: { n: 2, t: 'string' }, attributes: withN(attrs, 3) };
const Resource: Schema = { attributes: withN(attrs, 1) };

const SpanEvent: Schema = { timeUnixNano: { n: 1, t: 'fixed64' }, name: { n: 2, t: 'string' }, attributes: withN(attrs, 3) };
const SpanLink: Schema = {
  traceId: { n: 1, t: 'hex' },
  spanId: { n: 2, t: 'hex' },
  traceState: { n: 3, t: 'string' },
  attributes: withN(attrs, 4),
  flags: { n: 6, t: 'fixed32' },
};
const Status: Schema = { message: { n: 2, t: 'string' }, code: { n: 3, t: 'enum' } };
const Span: Schema = {
  traceId: { n: 1, t: 'hex' },
  spanId: { n: 2, t: 'hex' },
  traceState: { n: 3, t: 'string' },
  parentSpanId: { n: 4, t: 'hex' },
  name: { n: 5, t: 'string' },
  kind: { n: 6, t: 'enum' },
  startTimeUnixNano: { n: 7, t: 'fixed64' },
  endTimeUnixNano: { n: 8, t: 'fixed64' },
  attributes: withN(attrs, 9),
  events: { n: 11, t: () => SpanEvent, r: true },
  links: { n: 13, t: () => SpanLink, r: true },
  status: { n: 15, t: () => Status },
  flags: { n: 16, t: 'fixed32' },
};
const ScopeSpans: Schema = { scope: { n: 1, t: () => InstrumentationScope }, spans: { n: 2, t: () => Span, r: true }, schemaUrl: { n: 3, t: 'string' } };
const ResourceSpans: Schema = { resource: { n: 1, t: () => Resource }, scopeSpans: { n: 2, t: () => ScopeSpans, r: true }, schemaUrl: { n: 3, t: 'string' } };

const NumberDataPoint: Schema = {
  startTimeUnixNano: { n: 2, t: 'fixed64' },
  timeUnixNano: { n: 3, t: 'fixed64' },
  asDouble: { n: 4, t: 'double' },
  asInt: { n: 6, t: 'sfixed64' },
  attributes: withN(attrs, 7),
};
const HistogramDataPoint: Schema = {
  startTimeUnixNano: { n: 2, t: 'fixed64' },
  timeUnixNano: { n: 3, t: 'fixed64' },
  count: { n: 4, t: 'fixed64' },
  sum: { n: 5, t: 'double' },
  bucketCounts: { n: 6, t: 'packedFixed64' },
  explicitBounds: { n: 7, t: 'packedDouble' },
  attributes: withN(attrs, 9),
};
const Gauge: Schema = { dataPoints: { n: 1, t: () => NumberDataPoint, r: true } };
const Sum: Schema = {
  dataPoints: { n: 1, t: () => NumberDataPoint, r: true },
  aggregationTemporality: { n: 2, t: 'enum' },
  isMonotonic: { n: 3, t: 'bool' },
};
const Histogram: Schema = { dataPoints: { n: 1, t: () => HistogramDataPoint, r: true }, aggregationTemporality: { n: 2, t: 'enum' } };
const Metric: Schema = {
  name: { n: 1, t: 'string' },
  description: { n: 2, t: 'string' },
  unit: { n: 3, t: 'string' },
  gauge: { n: 5, t: () => Gauge },
  sum: { n: 7, t: () => Sum },
  histogram: { n: 9, t: () => Histogram },
};
const ScopeMetrics: Schema = { scope: { n: 1, t: () => InstrumentationScope }, metrics: { n: 2, t: () => Metric, r: true }, schemaUrl: { n: 3, t: 'string' } };
const ResourceMetrics: Schema = { resource: { n: 1, t: () => Resource }, scopeMetrics: { n: 2, t: () => ScopeMetrics, r: true }, schemaUrl: { n: 3, t: 'string' } };

const LogRecord: Schema = {
  timeUnixNano: { n: 1, t: 'fixed64' },
  severityNumber: { n: 2, t: 'enum' },
  severityText: { n: 3, t: 'string' },
  body: { n: 5, t: () => AnyValue },
  attributes: withN(attrs, 6),
  flags: { n: 8, t: 'fixed32' },
  traceId: { n: 9, t: 'hex' },
  spanId: { n: 10, t: 'hex' },
  observedTimeUnixNano: { n: 11, t: 'fixed64' },
};
const ScopeLogs: Schema = { scope: { n: 1, t: () => InstrumentationScope }, logRecords: { n: 2, t: () => LogRecord, r: true }, schemaUrl: { n: 3, t: 'string' } };
const ResourceLogs: Schema = { resource: { n: 1, t: () => Resource }, scopeLogs: { n: 2, t: () => ScopeLogs, r: true }, schemaUrl: { n: 3, t: 'string' } };

/** Schema's van ExportTraceServiceRequest, ExportMetricsServiceRequest en ExportLogsServiceRequest. */
export const OTLP_SCHEMAS = {
  traces: { resourceSpans: { n: 1, t: () => ResourceSpans, r: true } } as Schema,
  metrics: { resourceMetrics: { n: 1, t: () => ResourceMetrics, r: true } } as Schema,
  logs: { resourceLogs: { n: 1, t: () => ResourceLogs, r: true } } as Schema,
  keyValue: KeyValue,
};

// ---------------------------------------------------------------------------------------------------------
// Encoder

const WIRE_VARINT = 0;
const WIRE_I64 = 1;
const WIRE_LEN = 2;
const WIRE_I32 = 5;

function varint(value: bigint | number): number[] {
  let v = BigInt.asUintN(64, BigInt(value));
  const out: number[] = [];
  while (v > 0x7fn) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
  return out;
}

const tag = (n: number, wire: number): number[] => varint((n << 3) | wire);

function u64le(value: bigint | number | string): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(value)));
  return b;
}

function f64le(value: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(value);
  return b;
}

function lenDelimited(n: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from(tag(n, WIRE_LEN)), Buffer.from(varint(payload.length)), payload]);
}

function encodeScalar(n: number, t: Scalar, value: unknown): Buffer {
  switch (t) {
    case 'string':
      return lenDelimited(n, Buffer.from(String(value), 'utf8'));
    case 'hex':
      return lenDelimited(n, Buffer.from(String(value), 'hex'));
    case 'bool':
      return Buffer.from([...tag(n, WIRE_VARINT), value ? 1 : 0]);
    case 'int64':
    case 'uint32':
    case 'enum':
      return Buffer.from([...tag(n, WIRE_VARINT), ...varint(BigInt(value as string | number))]);
    case 'double':
      return Buffer.concat([Buffer.from(tag(n, WIRE_I64)), f64le(Number(value))]);
    case 'fixed64':
    case 'sfixed64':
      return Buffer.concat([Buffer.from(tag(n, WIRE_I64)), u64le(value as string)]);
    case 'fixed32': {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(Number(value) >>> 0);
      return Buffer.concat([Buffer.from(tag(n, WIRE_I32)), b]);
    }
    case 'packedFixed64':
      return lenDelimited(n, Buffer.concat((value as Array<string | number>).map((v) => u64le(v))));
    case 'packedDouble':
      return lenDelimited(n, Buffer.concat((value as number[]).map((v) => f64le(v))));
  }
}

/**
 * Codeert een bericht in OTLP/JSON-vorm naar protobuf. Velden die niet in het schema staan of null/undefined
 * zijn, worden overgeslagen. Nullen worden wel gecodeerd: dat is geldig en nodig voor oneof-velden (bijv. intValue 0).
 */
export function encodeMessage(schema: Schema, obj: Record<string, unknown>): Buffer {
  const parts: Buffer[] = [];
  for (const [key, field] of Object.entries(schema)) {
    const value = obj[key];
    if (value === undefined || value === null) continue;
    if (typeof field.t === 'function') {
      const sub = field.t();
      const items = field.r ? (value as Record<string, unknown>[]) : [value as Record<string, unknown>];
      for (const item of items) parts.push(lenDelimited(field.n, encodeMessage(sub, item)));
    } else if (field.r) {
      for (const item of value as unknown[]) parts.push(encodeScalar(field.n, field.t, item));
    } else {
      parts.push(encodeScalar(field.n, field.t, value));
    }
  }
  return Buffer.concat(parts);
}
