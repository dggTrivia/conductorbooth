import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {openPrivateStore} from './private-store.js';

test('local settings migrate once and survive a fresh app install', t => {
  const root = mkdtempSync(join(tmpdir(),'booth-private-store-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const legacy = join(root,'old-app');
  const upgrade = join(root,'new-app');
  const fresh = join(root,'fresh-profile');
  const profile = join(root,'existing-profile');
  const env = {LOCALAPPDATA:profile,XDG_DATA_HOME:profile};
  mkdirSync(join(legacy,'data'),{recursive:true});
  mkdirSync(upgrade);
  writeFileSync(join(legacy,'.env'),'DINKDONK_API_KEY=legacy-env-key\nTMDB_TOKEN=legacy-tmdb-token\n');
  writeFileSync(join(legacy,'data','keys.json'),JSON.stringify({dink:'saved-key'}));
  writeFileSync(join(legacy,'data','session.json'),JSON.stringify({phase:'idle',rules:{autoAt:20}}));
  const project = pathToFileURL(legacy + sep);
  const original = openPrivateStore(project,env);
  assert.deepEqual(original.read('keys.json',{}),{dink:'saved-key',tmdb:'legacy-tmdb-token'});
  assert.deepEqual(original.read('session.json',null),{phase:'idle',rules:{autoAt:20}});
  original.save('keys.json',{dink:'replacement-key',tmdb:'legacy-tmdb-token'});

  assert.equal(openPrivateStore(project,env).read('keys.json',{}).dink,'replacement-key');
  const updated = openPrivateStore(pathToFileURL(upgrade + sep),env);
  assert.equal(updated.read('keys.json',{}).dink,'replacement-key');
  assert.equal(updated.read('session.json',null).rules.autoAt,20);
  const empty = openPrivateStore(pathToFileURL(upgrade + sep),{LOCALAPPDATA:fresh,XDG_DATA_HOME:fresh});
  assert.deepEqual(empty.read('keys.json',{}),{});
  assert.equal(empty.read('session.json',null),null);
  assert.deepEqual(openPrivateStore(project,{CONDUCTORS_BOOTH_DATA_DIR:fresh}).read('keys.json',{}),{});
});
