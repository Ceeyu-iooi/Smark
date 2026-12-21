import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSchema } from "../lib/schema-atlas.mjs";
import { drawdbDocument, neighbors, findTables } from "../../frontend/src/schemaAtlas.js";
const read = path => readFileSync(new URL(path,import.meta.url),"utf8");
const ddl=read("../../backend/src/main/resources/schema.sql"), indexes=read("../../backend/src/main/java/io/semanote/data/SchemaIndexes.java");
const schema=parseSchema(ddl,indexes), doc=drawdbDocument(schema);
test("drawDB has every DDL table, field and directed foreign key, including composite keys and self-reference",()=>{
  assert.deepEqual(doc.tables.map(t=>t.name),[...ddl.matchAll(/^CREATE TABLE IF NOT EXISTS (\w+)/gm)].map(m=>m[1]));
  const expected=[...ddl.matchAll(/FOREIGN KEY\s*\((\w+)\) REFERENCES (\w+)\((\w+)\)/g)].map(m=>[m[1],m[2],m[3]]);
  assert.deepEqual(doc.relationships.map(r=>[r.startFieldId,r.endTableId,r.endFieldId]),expected);
  assert.ok(doc.tables.length>=16);
  for(const t of doc.tables){
    const source=schema.tables.find(s=>s.name===t.name);
    assert.deepEqual(t.fields.map(f=>f.name),source.fields.map(f=>f.name));
    assert.equal(new Set(t.fields.map(f=>f.id)).size,t.fields.length);
    assert.ok(t.fields.every(f=>typeof f.check==="string" && typeof f.primary==="boolean" && typeof f.unique==="boolean"));
  }
  assert.deepEqual(doc.tables.find(t=>t.name==="snapshotLabelCount").fields.filter(f=>f.primary).map(f=>f.name),["snapshotId","task","label"]);
  for(const r of doc.relationships){
    assert.ok(doc.tables.find(t=>t.id===r.startTableId)?.fields.some(f=>f.id===r.startFieldId));
    assert.ok(doc.tables.find(t=>t.id===r.endTableId)?.fields.some(f=>f.id===r.endFieldId));
  }
  assert.equal(doc.relationships.find(r=>r.startTableId==="annotationAssignment"&&r.startFieldId==="documentId").cardinality,"one_to_one");
  assert.equal(neighbors(schema,"annotationSnapshot").recursive[0].field,"baseSnapshotId");
  assert.equal(neighbors(schema,"workspaceAvatar").outgoing.length,0,"do not infer an undeclared FK from a userId column");
  assert.deepEqual(schema.tables.flatMap(t=>t.indices.filter(i=>i.startup).map(i=>i.name)),["documentsByArchiveUpdated","snapshotsByDocument"]);
});
test("schema only: sample or seed rows do not change the export; directions and search use canonical names",()=>{
  const augmented=ddl+"\nINSERT INTO workspaceUser (username) VALUES ('should-never-be-sent');";
  assert.deepEqual(drawdbDocument(parseSchema(augmented,indexes)),doc);
  assert.equal(doc.database,"mysql");
  assert.ok(findTables(schema,"文本").some(t=>t.name==="textDocument"));
  assert.ok(findTables(schema,"baseSnapshotId").some(t=>t.name==="annotationSnapshot"));
  assert.deepEqual(findTables(schema,"not-a-table-123"),[]);
  assert.ok(neighbors(schema,"textDocument").incoming.some(r=>r.table==="textRevision"));
  assert.ok(neighbors(schema,"textRevision").outgoing.some(r=>r.target==="textDocument"));
  assert.throws(()=>parseSchema(ddl.replace("REFERENCES textDocument(id)","REFERENCES missing(id)"),indexes),/Dangling/);
  assert.throws(()=>parseSchema(ddl.replace("id CHAR(36) PRIMARY KEY","id CARTOON PRIMARY KEY"),indexes),/Unsupported/);
});
