import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';

function readText(path) {
  try {
    return readFileSync(path,'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function readJson(path, fallback) {
  const text = readText(path);
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Could not read ${path}. Restore a valid copy before restarting.`);
  }
}

export function openPrivateStore(project, env = process.env) {
  const override = env.CONDUCTORS_BOOTH_DATA_DIR?.trim();
  const directory = override ? resolve(override) : process.platform === 'win32'
    ? join(env.LOCALAPPDATA || join(homedir(),'AppData','Local'),'ConductorsBooth')
    : join(env.XDG_DATA_HOME || join(homedir(),'.local','share'),'conductors-booth');
  mkdirSync(directory,{recursive:true,mode:0o700});

  const read = (name,fallback) => readJson(join(directory,name),fallback);
  function save(name,data) {
    const path = join(directory,name);
    const temporary = path + '.tmp';
    writeFileSync(temporary,JSON.stringify(data),{mode:0o600});
    renameSync(temporary,path);
  }

  // A designated data directory is independent of any previous installation.
  if (!override) {
    const legacy = fileURLToPath(new URL('./data/',project));
    const keysPath = join(directory,'keys.json');
    if (!existsSync(keysPath)) {
      const oldKeys = readJson(join(legacy,'keys.json'),{});
      const oldEnv = parseEnv(readText(fileURLToPath(new URL('.env',project))) ?? '');
      const keys = {
        dink:oldKeys.dink || oldEnv.DINKDONK_API_KEY || '',
        tmdb:oldKeys.tmdb || oldEnv.TMDB_TOKEN || ''
      };
      if (keys.dink || keys.tmdb) save('keys.json',keys);
    }
    if (!existsSync(join(directory,'session.json'))) {
      const previous = readJson(join(legacy,'session.json'),null);
      if (previous) save('session.json',previous);
    }
  }
  return {read,save};
}
