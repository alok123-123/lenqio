import {readFile,writeFile} from 'node:fs/promises';
const en=JSON.parse(await readFile('shared/locales/en.json','utf8'));let incomplete=false;let report='Translation coverage (unreviewed; English fallback enabled)\n';
for(const code of ['hi','ta','te','kn','ml','mr','bn']){const values=JSON.parse(await readFile('shared/locales/'+code+'.json','utf8'));const missing=Object.keys(en).filter(k=>!values[k]);report+=`${code}: ${Object.keys(values).length}/${Object.keys(en).length}; missing: ${missing.join(', ')}`.trimEnd()+'\n';if(missing.length)incomplete=true;}
console.log(report);await writeFile('TRANSLATION-COVERAGE.txt',report);if(incomplete&&process.argv.includes('--strict'))process.exitCode=1;
