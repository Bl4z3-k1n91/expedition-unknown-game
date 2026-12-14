export function parseCsv(text) {
  if (typeof text !== "string" || text.length === 0) throw new TypeError("CSV content is required.");
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records = [];
  let record = [], field = "", quoted = false, afterQuote = false;

  const finishField = () => {
    record.push(field);
    field = "";
    afterQuote = false;
  };
  const finishRecord = () => {
    finishField();
    if (record.some(value => value !== "")) records.push(record);
    record = [];
  };

  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        quoted = false;
        afterQuote = true;
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") finishField();
      else if (character === "\n") finishRecord();
      else if (character === "\r" && source[index + 1] === "\n") {
        finishRecord();
        index++;
      } else {
        throw new Error("Malformed CSV: unexpected character after a quoted field.");
      }
      continue;
    }

    if (character === '"') {
      if (field.length) throw new Error("Malformed CSV: quote inside an unquoted field.");
      quoted = true;
    } else if (character === ",") {
      finishField();
    } else if (character === "\n") {
      finishRecord();
    } else if (character === "\r" && source[index + 1] === "\n") {
      finishRecord();
      index++;
    } else if (character === "\r") {
      throw new Error("Malformed CSV: carriage return must be followed by a line feed.");
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error("Malformed CSV: unterminated quoted field.");
  if (afterQuote || field.length || record.length) finishRecord();
  if (!records.length) throw new Error("CSV must contain a header and at least one row.");

  const headers = records[0].map(header => header.trim());
  if (headers.some(header => !header)) throw new Error("CSV headers cannot be empty.");
  if (new Set(headers).size !== headers.length) throw new Error("CSV contains duplicate headers.");

  return records.slice(1).map((values, index) => {
    if (values.length !== headers.length) {
      throw new Error(`CSV row ${index + 2} has ${values.length} fields; expected ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
  });
}
