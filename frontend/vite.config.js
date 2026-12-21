import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSchema } from '../tools/lib/schema-atlas.mjs';

const atlasId = 'virtual:smark-schema-atlas';
const schemaInputs = ['resources/schema.sql', 'java/io/semanote/data/SchemaIndexes.java'].map(
  path => fileURLToPath(new URL('../backend/src/main/' + path, import.meta.url)),
);
const schemaAtlas = {
  name: 'smark-schema-atlas',
  resolveId(id) { if (id === atlasId) return '\0' + atlasId; },
  load(id) {
    if (id !== '\0' + atlasId) return;
    schemaInputs.forEach(path => this.addWatchFile(path));
    const [sql, indexes] = schemaInputs.map(path => readFileSync(path, 'utf8'));
    return 'export default ' + JSON.stringify(parseSchema(sql, indexes));
  },
};

export default defineConfig({
  plugins: [vue(), schemaAtlas],
  server: { port: 5173, strictPort: true, proxy: {
    '/api': { target: 'http://127.0.0.1:8081', changeOrigin: true },
    '/reference': { target: 'http://127.0.0.1:8081', changeOrigin: true },
  } },
  build: { outDir: 'dist', emptyOutDir: true },
});
