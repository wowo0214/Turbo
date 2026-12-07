import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDocChunksFromDisk } from '../lib/doc-chunks';
import { syncChunksToQdrant } from '../lib/qdrant';

const docsRoot = resolve(import.meta.dirname, '..');
const rootEnv = resolve(docsRoot, '..', '.env.local');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const contentDir = resolve(docsRoot, 'content/docs');
const chunks = loadDocChunksFromDisk(contentDir);

console.log(`Loaded ${chunks.length} section chunks from ${contentDir}`);
const summary = await syncChunksToQdrant(chunks);
console.log('Sync complete:', JSON.stringify(summary));
