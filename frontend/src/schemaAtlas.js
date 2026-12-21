// Names and colors are presentation only. Fields and edges exclusively come from MySQL DDL.
const groups = [
  ["文档与修订", "#267692", [["importBatch","导入批次"],["textDocument","工作文本"],["textRevision","修订版本"]]],
  ["标注与统计", "#6757a6", [["annotationJob","标注任务"],["annotationSnapshot","标注快照"],["snapshotMetrics","分层计数"],["snapshotLabelCount","标签计数"],["snapshotKeywordCount","关键词计数"]]],
  ["协作与账号", "#a46333", [["workspaceUser","协作成员"],["workspaceSession","登录会话"],["annotationAssignment","任务分配"],["assignmentEvent","流转记录"]]],
  ["配置与元数据", "#387e70", [["schemaVersion","结构版本"],["workspaceAvatar","成员头像"],["versionAuthor","版本作者"],["workspaceNotice","公告状态"]]],
];
export function describeTable(name) {
  for (const [group,color,entries] of groups) {
    const index = entries.findIndex(([id])=>id===name);
    if (index >= 0) return {group,color,label:entries[index][1],lane:groups.findIndex(([g])=>g===group),index};
  }
  return {group:"其他",color:"#686f7b",label:name,lane:groups.length,index:0};
}
export function neighbors(schema, name) {
  const edges=schema.relationships;
  return {
    incoming:edges.filter(r=>r.target===name && r.table!==name),
    outgoing:edges.filter(r=>r.table===name && r.target!==name),
    recursive:edges.filter(r=>r.table===name && r.target===name),
  };
}
export function findTables(schema, query) {
  const term=query.trim().toLowerCase();
  return schema.tables.filter(t=>[t.name,describeTable(t.name).label,describeTable(t.name).group,...t.fields.map(f=>f.name)].some(v=>v.toLowerCase().includes(term)));
}
export function drawdbDocument(schema) {
  // Native diagram JSON accepted by drawdb-io/drawdb, Import → JSON in a MySQL diagram.
  // Index definitions and field defaults remain DDL metadata, never row or credential values.
  const heights = new Map();
  const tables = schema.tables.map(t=>{
    const {color,lane}=describeTable(t.name);
    const y=heights.get(lane) ?? 40;
    heights.set(lane, y + (t.fields.length+2) * 38 + 88);
    return {
      id:t.name,name:t.name,x:60+lane*385,y,width:285,color,comment:"",
      fields:t.fields.map(f=>({id:f.name,name:f.name,type:f.type,size:f.size,default:f.default,
        unsigned:f.unsigned,check:"",primary:t.primary.includes(f.name),unique:f.unique || (t.primary.length===1 && t.primary.includes(f.name)),
        notNull:f.notNull || t.primary.includes(f.name),increment:false,comment:""})),
      indices:t.indices.map(i=>({name:i.name,unique:i.unique,fields:[...i.fields]})),
    };
  });
  return {title:"Smark · MySQL",database:"mysql",notes:[],subjectAreas:[],types:[],enums:[],views:[],tables,
    relationships:schema.relationships.map(r=>({
      id:r.name,name:r.name,startTableId:r.table,startFieldId:r.field,endTableId:r.target,endFieldId:r.targetField,
      cardinality:tables.find(t=>t.id===r.table).fields.find(f=>f.id===r.field).unique?"one_to_one":"many_to_one",
      updateConstraint:"No action",deleteConstraint:"No action",
    })),
  };
}
