// Only accepts the DDL subset checked into this project. Unknown declarations fail the build
// rather than silently inventing relationships. No connection, row query or credentials.
const identifier = /^[A-Za-z_]\w*$/;
const tablePattern = /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+(\w+)\s*\(([\s\S]*?)\)\s*ENGINE\s*=\s*InnoDB[^;]*;/gi;
function splitDeclarations(body) {
  const parts = []; let start = 0, depth = 0, quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'") { if (quoted && body[i + 1] === "'") { i++; continue; } quoted = !quoted; }
    if (quoted) continue;
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (!depth && c === ",") { parts.push(body.slice(start, i).trim()); start = i + 1; }
  }
  if (quoted || depth) throw new Error("Unbalanced table declaration");
  return [...parts, body.slice(start).trim()];
}
function columnNames(text) {
  return text.split(",").map((s) => {
    const name = s.trim().replace(/\s+(?:ASC|DESC)$/i, "");
    if (!identifier.test(name)) throw new Error("Unsupported index expression: " + name);
    return name;
  });
}
export function parseSchema(ddl, indexSource) {
  const tables = [], relationships = [];
  const source = ddl.replace(/^\s*--[^\n]*/gm, "");
  for (const m of source.matchAll(tablePattern)) {
    const table = {name:m[1], fields:[], indices:[]}; let primary = [];
    for (const part of splitDeclarations(m[2])) {
      let match;
      if ((match = part.match(/^(?:CONSTRAINT (\w+)\s+)?FOREIGN KEY\s*\((\w+)\) REFERENCES (\w+)\s*\((\w+)\)$/i))) {
        const [, name, field, target, targetField] = match;
        relationships.push({ name:name ?? `${table.name}_${field}_fk`, table:table.name, field, target, targetField });
      } else if ((match = part.match(/^PRIMARY KEY\s*\(([^)]+)\)$/i))) {
        primary = columnNames(match[1]);
      } else if ((match = part.match(/^(UNIQUE )?KEY (\w+)\s*\(([^)]+)\)$/i))) {
        table.indices.push({name:match[2], fields:columnNames(match[3]), unique:!!match[1], declaration:match[3]});
      } else if ((match = part.match(/^(\w+) (INT|BIGINT|CHAR|VARCHAR|TINYINT|TIMESTAMP|MEDIUMTEXT|JSON|BOOLEAN)(?:\((\d+)\))?(?:\s+(.*))?$/i))) {
        const [, name, type, size, rest=""] = match;
        const defaultValue = rest.match(/\bDEFAULT\s+(.+)$/i)?.[1] ?? "";
        if (!/^(?:(?:UNSIGNED|PRIMARY KEY|NOT NULL|NULL|UNIQUE)\s*)*(?:DEFAULT\s+(?:''|\d+|TRUE|FALSE|CURRENT_TIMESTAMP\(\d+\)))?$/i.test(rest)) throw new Error("Unsupported column options: " + part);
        if (/PRIMARY KEY/i.test(rest)) primary.push(name);
        table.fields.push({name,type:type.toUpperCase(),size:size || "",unsigned:/\bUNSIGNED\b/i.test(rest),notNull:/NOT NULL|PRIMARY KEY/i.test(rest),unique:/\bUNIQUE\b/i.test(rest),default:defaultValue});
      } else throw new Error("Unsupported schema declaration: " + part);
    }
    table.primary = primary; tables.push(table);
  }
  if (!tables.length || tables.length !== (source.match(/\bCREATE\s+TABLE\b/gi) || []).length) throw new Error("Unrecognized CREATE TABLE syntax");
  for (const [,name,table,decl] of indexSource.matchAll(/"CREATE INDEX (\w+) ON (\w+)\s*\(([^)]+)\)"/g)) {
    const target = tables.find(t=>t.name===table);
    if (!target) throw new Error("Unknown startup index table: " + table);
    target.indices.push({name,fields:columnNames(decl),unique:false,declaration:decl,startup:true});
  }
  for (const t of tables) {
    if (!t.primary.length || ![...t.primary,...t.indices.flatMap(i=>i.fields)].every(f=>t.fields.some(c=>c.name===f))) throw new Error("Invalid key: " + t.name);
  }
  for (const r of relationships) {
    for (const [t,f] of [[r.table,r.field],[r.target,r.targetField]]) if (!tables.find(x=>x.name===t)?.fields.some(c=>c.name===f)) throw new Error("Dangling foreign key: " + r.name);
  }
  return {tables,relationships};
}
