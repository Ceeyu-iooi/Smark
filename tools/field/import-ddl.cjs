const esbuild=require('../../profile/fieldwork/node_modules/esbuild'),fs=require('fs')
esbuild.buildSync({entryPoints:['profile/fieldwork/drawdb/src/utils/importSQL/mysql.js'],bundle:true,platform:'node',outfile:'profile/fieldwork/import.cjs',loader:{'.png':'empty','.svg':'empty','.jsx':'jsx','.js':'jsx'}})
const {Parser}=require('../../profile/fieldwork/drawdb/node_modules/@drawdb/node-sql-parser')
const ddl=fs.readFileSync('backend/src/main/resources/schema.sql','utf8').match(/CREATE TABLE[^;]+;/g).join('\n')
const ast=new Parser().astify(ddl,{database:'MySQL'})
const data=require('../../profile/fieldwork/import.cjs').fromMySQL(ast,'mysql')

if(data.tables.length!==ast.length || data.relationships.length!==(ddl.match(/FOREIGN KEY/gi)||[]).length)throw Error('Incomplete import');
const heights=[60,60,60,60];
for(const t of data.tables){
  const lane=heights.indexOf(Math.min(...heights));
  t.x=60+lane*390;t.y=heights[lane];t.width=310;
  heights[lane]+=160+42*t.fields.length;
  for(const f of t.fields)if(f.primary)f.notNull=true;
}
const diagram={title:'Smark',database:'mysql',...data,notes:[],subjectAreas:[],types:[],enums:[],views:[]};
fs.writeFileSync('frontend/src/field/mysql.json',JSON.stringify(diagram,null,2)+'\n');
