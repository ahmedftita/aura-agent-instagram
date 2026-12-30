// Formula-injection safe CSV serializer and RFC-4180 style parser

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (FORMULA_PREFIX.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(rows, columns) {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((c) => {
        const val = typeof c.value === 'function' ? c.value(row) : row[c.key];
        return escapeCsvCell(val);
      })
      .join(',')
  );
  // Prepend UTF-8 BOM so Excel renders French/Arabic characters accurately
  return `\uFEFF${[header, ...lines].join('\r\n')}`;
}

export function parseCsv(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let current = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      current.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      current.push(field.trim());
      if (current.some((v) => v !== '')) rows.push(current);
      current = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      current.push(field.trim());
      if (current.some((v) => v !== '')) rows.push(current);
      current = [];
      field = '';
    } else {
      field += ch;
    }
  }
  current.push(field.trim());
  if (current.some((v) => v !== '')) rows.push(current);

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}
