import { normalizePath } from './map-zip';

type FileType = 'dff' | 'txd';

/** Path of the file for the id of the object it replaces */
export type Replacements = Record<FileType, Map<number, string>>;

const STRING = `"[^"\\n]*"|'[^'\\n]*'`;
/** Only from its start, very long names would take forever otherwise */
const NAME = '(?<![\\w.])[\\w.]+';
const ID = `(${NAME}|\\d+)`;

/** local textures = engineLoadTXD("files/palm.txd") */
const LOAD = new RegExp(`(${NAME})\\s*=\\s*engineLoad(?:TXD|DFF)\\s*\\(\\s*(${STRING})`, 'g');
/** local model = 622 */
const NUMBER = new RegExp(`(${NAME})\\s*=\\s*(\\d{3,5})\\b`, 'g');
/** engineImportTXD(textures, 622), the first value can also be the call that loads the file */
const REPLACE = new RegExp(`engine(ImportTXD|ReplaceModel)\\s*\\(\\s*(?:engineLoad(?:TXD|DFF)\\s*\\(\\s*(${STRING})[^()]*\\)|(${NAME}))\\s*,\\s*${ID}`, 'g');

/** Lists for a loop, like { "palm.txd", 622 } or [622] = "palm.txd" */
const LIST = /(?:\[\s*(\d{3,5})\s*\]\s*=\s*)?\{([^{}]*)\}/g;
const LIST_ENTRY = new RegExp(`\\[\\s*(\\d{3,5})\\s*\\]\\s*=\\s*(${STRING})`, 'g');
const STRINGS = new RegExp(STRING, 'g');
const NUMBERS = /(?<![\w.])\d{3,5}(?![\w.])/g;

const unquote = (text: string) => normalizePath(text.slice(1, -1));

/** Scripts are only read and never run. What they decide while the map is running stays unknown. The scripts have to be without comments. */
export function readReplacements(scripts: string[], files: Set<string>, isObject: (id: number) => boolean): Replacements {
  const found: Replacements = { dff: new Map(), txd: new Map() };

  for (const code of scripts) readCalls(code, files, found);
  if (!scripts.some((code) => /engine(?:ImportTXD|ReplaceModel)/.test(code))) return found;

  const listed: Replacements = { dff: new Map(), txd: new Map() };
  for (const code of scripts) readLists(code, files, isObject, listed);
  readFileNames(files, isObject, listed);

  // A call is certain, a list only looks like it
  return { dff: new Map([...listed.dff, ...found.dff]), txd: new Map([...listed.txd, ...found.txd]) };
}

function readCalls(code: string, files: Set<string>, found: Replacements) {
  const steps = [LOAD, NUMBER, REPLACE].flatMap((pattern) => [...code.matchAll(pattern)].map((match) => ({ pattern, match })));
  // In the order of the script, as many use the same variable for one file after another
  steps.sort((a, b) => a.match.index - b.match.index);

  const paths = new Map<string, string>();
  const numbers = new Map<string, number>();

  for (const { pattern, match } of steps) {
    if (pattern === LOAD) {
      paths.set(match[1]!, unquote(match[2]!));
    } else if (pattern === NUMBER) {
      numbers.set(match[1]!, Number(match[2]));
    } else {
      const [, action, text, variable, target] = match;
      const path = text ? unquote(text) : paths.get(variable!);
      const id = Number(target) || numbers.get(target!);
      if (path && id && files.has(path)) found[action === 'ImportTXD' ? 'txd' : 'dff'].set(id, path);
    }
  }
}

function readLists(code: string, files: Set<string>, isObject: (id: number) => boolean, listed: Replacements) {
  const names = groupByName(files);
  const add = (id: number, text: string) => {
    const name = unquote(text);
    for (const path of files.has(name) ? [name] : (names.get(getName(name)) ?? [])) listed[getType(path)].set(id, path);
  };

  for (const [, id, text] of code.matchAll(LIST_ENTRY)) {
    if (isObject(Number(id))) add(Number(id), text!);
  }

  for (const [, key, content] of code.matchAll(LIST)) {
    // The numbers inside of a text don't count
    const numbers = [key, ...(content!.replace(STRINGS, ' ').match(NUMBERS) ?? [])].map(Number);
    const id = numbers.find(isObject);
    if (id) for (const [text] of content!.matchAll(STRINGS)) add(id, text);
  }
}

/** Some loops only use the id, like engineLoadDFF(id .. ".dff") */
function readFileNames(files: Set<string>, isObject: (id: number) => boolean, listed: Replacements) {
  for (const path of files) {
    const id = Number(getName(path));
    if (isObject(id) && !listed[getType(path)].has(id)) listed[getType(path)].set(id, path);
  }
}

function groupByName(files: Set<string>) {
  const names = new Map<string, string[]>();
  for (const path of files) names.set(getName(path), [...(names.get(getName(path)) ?? []), path]);

  return names;
}

const getType = (path: string) => path.slice(-3) as FileType;

const getName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.(?:dff|txd)$/, '');
