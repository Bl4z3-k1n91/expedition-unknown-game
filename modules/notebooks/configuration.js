const TYPES = new Set(["object", "array", "string", "integer", "number", "boolean", "null"]);
const KEYS = new Set(["type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "uniqueItems", "minLength", "maxLength", "minimum", "maximum", "enum", "default"]);
const own = (object, key) => Object.hasOwn(object, key);
const objectValue = value => value !== null && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fail = (path, message) => { throw new TypeError(`${path}: ${message}`); };

// Deliberately bounded JSON Schema subset; unsupported keywords fail at registration.
export function validateConfigurationSchema(schema, path = "configurationSchema", depth = 0) {
  if (depth > 20 || !objectValue(schema) || !TYPES.has(schema.type)) fail(path, "supported type required");
  for (const key of Object.keys(schema)) if (!KEYS.has(key)) fail(path, `unsupported keyword ${key}`);
  const allowedByType = {
    object: ["properties", "required", "additionalProperties"], array: ["items", "minItems", "maxItems", "uniqueItems"],
    string: ["minLength", "maxLength"], number: ["minimum", "maximum"], integer: ["minimum", "maximum"], boolean: [], null: []
  };
  for (const key of Object.keys(schema)) {
    if (!["type", "enum", "default", ...allowedByType[schema.type]].includes(key)) fail(path, `${key} is not valid for ${schema.type}`);
  }
  if (schema.type === "object") {
    if (schema.properties !== undefined && !objectValue(schema.properties)) fail(path, "properties must be an object");
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) fail(path, "unknown properties must be rejected");
    for (const [key, child] of Object.entries(schema.properties || {})) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail(path, "reserved property name");
      validateConfigurationSchema(child, `${path}.${key}`, depth + 1);
    }
    if (schema.required !== undefined && (!Array.isArray(schema.required) || new Set(schema.required).size !== schema.required.length
      || schema.required.some(key => typeof key !== "string" || !own(schema.properties || {}, key)))) fail(path, "required must name declared properties");
  }
  if (schema.type === "array") {
    validateConfigurationSchema(schema.items, `${path}.items`, depth + 1);
    if (schema.uniqueItems !== undefined && typeof schema.uniqueItems !== "boolean") fail(path, "uniqueItems must be boolean");
  }
  for (const key of ["minItems", "maxItems", "minLength", "maxLength"]) {
    if (own(schema, key) && (!Number.isSafeInteger(schema[key]) || schema[key] < 0)) fail(path, `${key} must be a nonnegative integer`);
  }
  for (const key of ["minimum", "maximum"]) {
    if (own(schema, key) && !Number.isFinite(schema[key])) fail(path, `${key} must be finite`);
  }
  for (const [min, max] of [["minItems", "maxItems"], ["minLength", "maxLength"], ["minimum", "maximum"]]) {
    if (own(schema, min) && own(schema, max) && schema[min] > schema[max]) fail(path, `${min} exceeds ${max}`);
  }
  if (own(schema, "enum")) {
    if (!Array.isArray(schema.enum) || !schema.enum.length || !["string", "integer", "number", "boolean", "null"].includes(schema.type)) fail(path, "enum requires nonempty scalar choices");
    const { enum: choices, default: ignored, ...base } = schema;
    for (const choice of choices) validateValue(base, choice, path);
    if (new Set(choices).size !== choices.length) fail(path, "enum choices must be unique");
  }
  if (own(schema, "default")) validateValue(schema, schema.default, `${path}.default`);
}

function validateValue(schema, value, path) {
  const matches = schema.type === "object" ? objectValue(value)
    : schema.type === "array" ? Array.isArray(value)
      : schema.type === "null" ? value === null
        : schema.type === "integer" ? Number.isSafeInteger(value)
          : schema.type === "number" ? typeof value === "number" && Number.isFinite(value)
            : typeof value === schema.type;
  if (!matches) fail(path, `expected ${schema.type}`);
  if (schema.enum && !schema.enum.includes(value)) fail(path, "value is not an approved choice");
  if (schema.type === "object") {
    const properties = schema.properties || {}, result = {};
    for (const key of Object.keys(value)) if (!own(properties, key)) fail(`${path}.${key}`, "unknown setting");
    for (const [key, rule] of Object.entries(properties)) {
      if (own(value, key)) result[key] = validateValue(rule, value[key], `${path}.${key}`);
      else if (own(rule, "default")) result[key] = validateValue(rule, rule.default, `${path}.${key}`);
      else if ((schema.required || []).includes(key)) fail(`${path}.${key}`, "required setting");
    }
    return result;
  }
  if (schema.type === "array") {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) fail(path, "invalid item count");
    const result = value.map((item, index) => validateValue(schema.items, item, `${path}[${index}]`));
    if (schema.uniqueItems && new Set(result.map(item => JSON.stringify(item))).size !== result.length) fail(path, "items must be unique");
    return result;
  }
  if (schema.type === "string" && (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity))) fail(path, "invalid string length");
  if (["number", "integer"].includes(schema.type) && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) fail(path, "value is outside the approved range");
  return value;
}

export function validateConfiguration(schema, parameters) {
  return validateValue(schema, parameters, "parameters");
}

export const EMPTY_CONFIGURATION_SCHEMA = Object.freeze({ type: "object", properties: Object.freeze({}) });

export function freezeContract(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeContract(child);
    Object.freeze(value);
  }
  return value;
}
