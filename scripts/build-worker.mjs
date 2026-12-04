import {build} from 'esbuild';
import {readFile,readdir,mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
const assets={};
async function walk(dir,prefix=''){for(const f of await readdir(dir,{withFileTypes:true})){const rel=prefix+'/'+f.name;if(f.isDirectory())await walk(path.join(dir,f.name),rel);else{const ext=path.extname(f.name);assets[rel]={body:(await readFile(path.join(dir,f.name))).toString('base64'),type:({'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'}[ext]||'application/octet-stream')};}}}
await walk('dist/client');
await mkdir('dist/server',{recursive:true});
await build({entryPoints:['backend/worker.ts'],outfile:'dist/server/index.js',bundle:true,format:'esm',platform:'browser',target:'es2022',define:{__ASSETS__:JSON.stringify(assets)}});
await mkdir('dist/.openai',{recursive:true});await copyFile('.openai/hosting.json','dist/.openai/hosting.json');
console.log('Worker and web assets built.');
