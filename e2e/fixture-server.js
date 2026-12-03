import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root = mkdtempSync(join(tmpdir(),'booth-browser-check-'));
process.env.CONDUCTORS_BOOTH_DATA_DIR = root;
process.env.CONDUCTORS_BOOTH_OFFLINE = '1';
process.on('exit',() => rmSync(root,{recursive:true,force:true}));
await import('../server.js');
