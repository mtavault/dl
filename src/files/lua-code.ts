/** Lua accepts all of these as the end of a line */
export const normalizeLines = (code: string) => code.replace(/\r\n?/g, '\n');

const LONG_BRACKET = /\[(=*)\[/y;

/** Comments become spaces, so everything else stays in its place */
export function blankComments(code: string) {
  let result = '';
  let copied = 0;
  let index = 0;

  while (index < code.length) {
    if (code.startsWith('--', index)) {
      const end = findLongEnd(code, index + 2) ?? findLineEnd(code, index);
      result += code.slice(copied, index) + code.slice(index, end).replace(/[^\n]/g, ' ');
      copied = end;
      index = end;
    } else {
      index = findStringEnd(code, index) ?? index + 1;
    }
  }

  return result + code.slice(copied);
}

/** Two dashes in a text don't start a comment. Without this, they could hide the code behind them. */
function findStringEnd(code: string, start: number) {
  const quote = code[start];
  if (quote === '[') return findLongEnd(code, start);
  if (quote !== '"' && quote !== "'") return undefined;

  let index = start + 1;
  while (index < code.length && code[index] !== quote && code[index] !== '\n') index += code[index] === '\\' ? 2 : 1;

  return index + 1;
}

/** For [[ ]] and [==[ ]==], which can have several lines */
function findLongEnd(code: string, start: number) {
  LONG_BRACKET.lastIndex = start;
  const open = LONG_BRACKET.exec(code);
  if (!open) return undefined;

  const close = `]${open[1]}]`;
  const end = code.indexOf(close, LONG_BRACKET.lastIndex);

  return end === -1 ? code.length : end + close.length;
}

function findLineEnd(code: string, start: number) {
  const end = code.indexOf('\n', start);

  return end === -1 ? code.length : end;
}
