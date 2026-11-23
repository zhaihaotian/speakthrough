// One JSON schema per task, used on both sides of hybrid inference: as-is for the on-device
// model (Prompt API `responseConstraint`) and converted to the SDK's OpenAPI-style `responseSchema`
// for cloud Gemini.

export type JsonType = 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';

export interface JsonSchema {
  /** `[T, 'null']` marks a nullable value. */
  type: JsonType | readonly [JsonType, 'null'];
  description?: string;
  enum?: readonly string[];
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  additionalProperties?: false;
  items?: JsonSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

/**
 * Object schema with every key required unless listed in `optional`. Always closed: without
 * `additionalProperties: false` Gemini Nano invents extra keys and latency doubles (measured).
 */
export function obj(properties: Record<string, JsonSchema>, optional: readonly string[] = []): JsonSchema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
    additionalProperties: false,
  };
}

export const str = (description?: string): JsonSchema => (description ? { type: 'string', description } : { type: 'string' });
export const int = (description?: string): JsonSchema => (description ? { type: 'integer', description } : { type: 'integer' });
export const bool = (): JsonSchema => ({ type: 'boolean' });
export const arr = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
export const oneOf = (values: readonly string[]): JsonSchema => ({ type: 'string', enum: values });

/** The subset of the SDK's `SchemaRequest` that toCloudSchema produces. */
export interface CloudSchema {
  type: JsonType;
  nullable?: boolean;
  description?: string;
  enum?: string[];
  properties?: Record<string, CloudSchema>;
  required?: string[];
  propertyOrdering?: string[];
  items?: CloudSchema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  [key: string]: unknown;
}

/**
 * JSON schema → the cloud `responseSchema` dialect: no `additionalProperties` (the cloud API
 * rejects unknown schema fields), `nullable` instead of a type union, and `propertyOrdering` so
 * the cloud model writes keys in the order the prompt shows them.
 */
export function toCloudSchema(schema: JsonSchema): CloudSchema {
  const nullable = typeof schema.type !== 'string';
  const type: JsonType = typeof schema.type === 'string' ? schema.type : schema.type[0];
  const out: CloudSchema = { type };
  if (nullable) out.nullable = true;
  if (schema.description !== undefined) out.description = schema.description;
  if (schema.enum) out.enum = [...schema.enum];
  if (schema.properties) {
    const properties: Record<string, CloudSchema> = {};
    for (const [key, value] of Object.entries(schema.properties)) properties[key] = toCloudSchema(value);
    out.properties = properties;
    out.propertyOrdering = Object.keys(schema.properties);
  }
  if (schema.required) out.required = [...schema.required];
  if (schema.items) out.items = toCloudSchema(schema.items);
  if (schema.minimum !== undefined) out.minimum = schema.minimum;
  if (schema.maximum !== undefined) out.maximum = schema.maximum;
  if (schema.minItems !== undefined) out.minItems = schema.minItems;
  if (schema.maxItems !== undefined) out.maxItems = schema.maxItems;
  return out;
}

const LENGTH_KEYS = ['maxLength', 'minLength', 'pattern', 'format'];

/**
 * Lists everything in a schema that is known to hurt the on-device model: an open object, a
 * property missing from `properties`, length or pattern limits. Empty when the schema is clean.
 */
export function schemaProblems(schema: unknown, path = '$'): string[] {
  if (typeof schema !== 'object' || schema === null) return [`${path}: not a schema object`];
  const node = schema as Record<string, unknown>;
  const problems: string[] = [];
  for (const key of LENGTH_KEYS) if (key in node) problems.push(`${path}: has ${key}`);
  const type = Array.isArray(node.type) ? node.type[0] : node.type;
  if (typeof type !== 'string') problems.push(`${path}: no type`);
  if (type === 'object') {
    if (node.additionalProperties !== false) problems.push(`${path}: additionalProperties is not false`);
    const properties = node.properties;
    if (typeof properties !== 'object' || properties === null) {
      problems.push(`${path}: object without properties`);
    } else {
      const keys = Object.keys(properties);
      const required = Array.isArray(node.required) ? node.required : [];
      for (const name of required) if (!keys.includes(String(name))) problems.push(`${path}: required key "${String(name)}" is not a property`);
      for (const key of keys) problems.push(...schemaProblems((properties as Record<string, unknown>)[key], `${path}.${key}`));
    }
  }
  if (type === 'array') {
    if (node.items === undefined) problems.push(`${path}: array without items`);
    else problems.push(...schemaProblems(node.items, `${path}[]`));
  }
  return problems;
}
