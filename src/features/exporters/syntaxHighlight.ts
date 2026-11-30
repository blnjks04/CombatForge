/**
 * Lightweight, dependency-free line tokenizer for the export preview.
 * Supports cpp, csharp, gdscript, python, json, csv, tres, ini (and plain text).
 * Block comments and Python triple-quoted strings carry state across lines.
 */
import type { ExportFile } from './exportCommon';

export type TokenKind = 'plain' | 'keyword' | 'type' | 'string' | 'number' | 'comment' | 'macro' | 'func' | 'key' | 'punct' | 'section';

export interface Token {
  kind: TokenKind;
  text: string;
}

type Lang = ExportFile['language'];

const CPP_KEYWORDS = new Set(
  'auto bool break case char class const constexpr continue default delete do double else enum explicit extern false float for friend if inline int long namespace new nullptr operator private protected public return short signed sizeof static static_cast struct switch template this true typedef typename union unsigned using virtual void volatile while'.split(' '),
);
const CPP_TYPES = new Set('int8 int16 int32 int64 uint8 uint16 uint32 uint64 TArray TMap TSet FName FString FText FVector FRotator FGameplayTag FGameplayTagContainer FTableRowBase'.split(' '));
const CS_KEYWORDS = new Set(
  'abstract as base bool break case catch class const continue default do double else enum event false finally float for foreach if in int interface internal is lock long namespace new null object out override params private protected public readonly ref return sealed short static string struct switch this throw true try typeof uint ulong using var virtual void where while yield get set'.split(' '),
);
const GD_KEYWORDS = new Set(
  'and as break class class_name const continue elif else enum extends for func if in is match not null or pass preload return self signal static super true false var void while await'.split(' '),
);
const GD_TYPES = new Set(
  'int float bool String StringName Vector2 Vector3 Basis Transform3D Array Dictionary PackedStringArray Resource Shape3D SphereShape3D CapsuleShape3D BoxShape3D Node Node3D'.split(' '),
);
const PY_KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self cls'.split(' '),
);
const PY_BUILTINS = new Set(
  'abs all any bool dict dir enumerate float format getattr globals hasattr int isinstance len list max min object open print range round set setattr sorted str sum super tuple type zip Exception ValueError KeyError TypeError RuntimeError'.split(' '),
);
const TRES_TYPES =new Set('ExtResource SubResource Vector3 Vector2 Array PackedStringArray Color Transform3D Basis'.split(' '));

const NUM_RE = /^-?(?:0x[0-9a-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)[fFuUlL]?/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

export interface TokenizeState {
  inBlockComment: boolean;
  /** Open Python triple-quote delimiter while inside a multi-line string, else null. */
  pyTriple?: string | null;
}

function readString(line: string, i: number, q: string): number {
  let j = i + 1;
  while (j < line.length) {
    if (line[j] === '\\') j += 2;
    else if (line[j] === q) return j + 1;
    else j++;
  }
  return line.length;
}

function codeLine(line: string, lang: 'cpp' | 'csharp' | 'gdscript', state: TokenizeState): Token[] {
  const out: Token[] = [];
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  const lineComment = lang === 'gdscript' ? '#' : '//';
  if (lang === 'cpp' && !state.inBlockComment && /^\s*#/.test(line)) {
    push('macro', line);
    return out;
  }
  let prevNonSpace = '';
  while (i < line.length) {
    if (state.inBlockComment) {
      const end = line.indexOf('*/', i);
      if (end < 0) {
        push('comment', line.slice(i));
        return out;
      }
      push('comment', line.slice(i, end + 2));
      i = end + 2;
      state.inBlockComment = false;
      continue;
    }
    const rest = line.slice(i);
    const ch = line[i];
    if (rest.startsWith(lineComment) || (lang === 'gdscript' && rest.startsWith('##'))) {
      push('comment', rest);
      break;
    }
    if (lang !== 'gdscript' && rest.startsWith('/*')) {
      state.inBlockComment = true;
      push('comment', '/*');
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || (ch === '$' && line[i + 1] === '"') || (ch === '&' && line[i + 1] === '"')) {
      const start = i;
      const qi = ch === '$' || ch === '&' ? i + 1 : i;
      const end = readString(line, qi, line[qi]);
      push('string', line.slice(start, end));
      i = end;
      prevNonSpace = '"';
      continue;
    }
    if (lang === 'gdscript' && ch === '@') {
      const m = IDENT_RE.exec(line.slice(i + 1));
      const text = `@${m ? m[0] : ''}`;
      push('macro', text);
      i += text.length;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] ?? ''))) {
      const m = NUM_RE.exec(rest);
      if (m) {
        push('number', m[0]);
        i += m[0].length;
        prevNonSpace = '0';
        continue;
      }
    }
    const id = IDENT_RE.exec(rest);
    if (id) {
      const word = id[0];
      const after = line.slice(i + word.length).match(/^\s*(.)/)?.[1] ?? '';
      let kind: TokenKind = 'plain';
      if (lang === 'cpp') {
        if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) kind = 'macro';
        else if (CPP_KEYWORDS.has(word)) kind = 'keyword';
        else if (CPP_TYPES.has(word) || /^[FEU][A-Z][A-Za-z0-9]*$/.test(word)) kind = 'type';
        else if (after === '(') kind = 'func';
      } else if (lang === 'csharp') {
        if (prevNonSpace === '[' && /^[A-Z]/.test(word)) kind = 'macro';
        else if (CS_KEYWORDS.has(word)) kind = 'keyword';
        else if (/^[A-Z]/.test(word)) kind = after === '(' ? 'func' : 'type';
        else if (after === '(') kind = 'func';
      } else {
        if (GD_KEYWORDS.has(word)) kind = 'keyword';
        else if (GD_TYPES.has(word) || /^[A-Z][a-z]/.test(word)) kind = 'type';
        else if (/^[A-Z][A-Z0-9_]+$/.test(word)) kind = 'number';
        else if (after === '(') kind = 'func';
      }
      push(kind, word);
      i += word.length;
      prevNonSpace = word[word.length - 1];
      continue;
    }
    if (/\s/.test(ch)) {
      push('plain', ch);
      i++;
      continue;
    }
    push(/[{}()[\];,.<>:=+\-*/!&|?]/.test(ch) ? 'punct' : 'plain', ch);
    prevNonSpace = ch;
    i++;
  }
  return out;
}

const PY_STRING_START = /^([rRbBuUfF]{0,2})("""|'''|"|')/;
const PY_NUM_RE = /^(?:0[xXoObB][0-9a-fA-F_]+|\d[\d_]*\.?[\d_]*(?:[eE][+-]?\d+)?|\.\d+)j?/;

/** Python: # comments, '' "" and multi-line triple-quoted strings (with prefixes), decorators, numbers. */
function pythonLine(line: string, state: TokenizeState): Token[] {
  const out: Token[] = [];
  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  /** End index (exclusive) of a triple-quoted body starting at `from`, or -1 when it continues on the next line. */
  const tripleEnd = (from: number, delim: string) => {
    let j = from;
    while (j < line.length) {
      if (line[j] === '\\') j += 2;
      else if (line.startsWith(delim, j)) return j + 3;
      else j++;
    }
    return -1;
  };
  let i = 0;
  let atLineStart = true;
  while (i < line.length) {
    if (state.pyTriple) {
      const end = tripleEnd(i, state.pyTriple);
      if (end < 0) {
        push('string', line.slice(i));
        return out;
      }
      push('string', line.slice(i, end));
      i = end;
      state.pyTriple = null;
      atLineStart = false;
      continue;
    }
    const rest = line.slice(i);
    const ch = line[i];
    if (ch === '#') {
      push('comment', rest);
      break;
    }
    const str = PY_STRING_START.exec(rest);
    if (str && (str[1] === '' || !/[A-Za-z0-9_]/.test(line[i - 1] ?? ''))) {
      const [, prefix, q] = str;
      const bodyStart = i + prefix.length + q.length;
      if (q.length === 3) {
        const end = tripleEnd(bodyStart, q);
        if (end < 0) {
          push('string', rest);
          state.pyTriple = q;
          return out;
        }
        push('string', line.slice(i, end));
        i = end;
      } else {
        const end = readString(line, i + prefix.length, q);
        push('string', line.slice(i, end));
        i = end;
      }
      atLineStart = false;
      continue;
    }
    if (ch === '@' && atLineStart) {
      const m = /^@[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
      const text = m ? m[0] : '@';
      push('macro', text);
      i += text.length;
      atLineStart = false;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] ?? ''))) {
      const m = PY_NUM_RE.exec(rest);
      if (m) {
        push('number', m[0]);
        i += m[0].length;
        atLineStart = false;
        continue;
      }
    }
    const id = IDENT_RE.exec(rest);
    if (id) {
      const word = id[0];
      const after = line.slice(i + word.length).match(/^\s*(.)/)?.[1] ?? '';
      let kind: TokenKind = 'plain';
      if (PY_KEYWORDS.has(word)) kind = 'keyword';
      else if (PY_BUILTINS.has(word)) kind = 'type';
      else if (/^[A-Z][A-Z0-9_]+$/.test(word)) kind = 'macro';
      else if (after === '(') kind = 'func';
      push(kind, word);
      i += word.length;
      atLineStart = false;
      continue;
    }
    if (/\s/.test(ch)) {
      push('plain', ch);
      i++;
      continue;
    }
    push(/[{}()[\];,.<>:=+\-*/!&|%~^]/.test(ch) ? 'punct' : 'plain', ch);
    atLineStart = false;
    i++;
  }
  return out;
}

function jsonLine(line: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '"') {
      const end = readString(line, i, '"');
      const isKey = /^\s*:/.test(line.slice(end));
      out.push({ kind: isKey ? 'key' : 'string', text: line.slice(i, end) });
      i = end;
      continue;
    }
    const rest = line.slice(i);
    const m = NUM_RE.exec(rest);
    if (m && (ch === '-' || /[0-9]/.test(ch))) {
      out.push({ kind: 'number', text: m[0] });
      i += m[0].length;
      continue;
    }
    const w = /^(true|false|null)/.exec(rest);
    if (w) {
      out.push({ kind: 'keyword', text: w[0] });
      i += w[0].length;
      continue;
    }
    out.push({ kind: /[{}[\]:,]/.test(ch) ? 'punct' : 'plain', text: ch });
    i++;
  }
  return merge(out);
}

function csvLine(line: string, isHeader: boolean): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ',') {
      out.push({ kind: 'punct', text: ',' });
      i++;
      continue;
    }
    let end = i;
    if (ch === '"') {
      end = i + 1;
      while (end < line.length) {
        if (line[end] === '"' && line[end + 1] === '"') end += 2;
        else if (line[end] === '"') {
          end++;
          break;
        } else end++;
      }
    } else {
      while (end < line.length && line[end] !== ',') end++;
    }
    const cell = line.slice(i, end);
    const kind: TokenKind = isHeader ? 'key' : ch === '"' ? 'string' : /^-?\d+(\.\d+)?$/.test(cell) ? 'number' : out.length === 0 ? 'type' : 'plain';
    out.push({ kind, text: cell });
    i = end;
  }
  return out;
}

/** Godot .tres and .ini share a section/key=value layout. */
function iniLike(line: string, lang: 'tres' | 'ini'): Token[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith(';') || (lang === 'ini' && trimmed.startsWith('#'))) return [{ kind: 'comment', text: line }];
  if (trimmed.startsWith('[')) {
    // [section attr="x" attr2=1]
    if (lang === 'ini') return [{ kind: 'section', text: line }];
    const m = /^(\s*\[)([A-Za-z_]+)(.*?)(\]?)$/.exec(line);
    if (!m) return [{ kind: 'section', text: line }];
    const parts: Token[] = [
      { kind: 'punct', text: m[1] },
      { kind: 'section', text: m[2] },
      ...valueTokens(m[3]),
      { kind: 'punct', text: m[4] },
    ];
    return merge(parts.filter((t) => t.text));
  }
  const eq = line.indexOf('=');
  if (eq < 0) return [{ kind: 'plain', text: line }];
  const key = line.slice(0, eq);
  const out: Token[] = [
    { kind: key.trimStart().startsWith('+') ? 'macro' : 'key', text: key },
    { kind: 'punct', text: '=' },
  ];
  return merge([...out, ...valueTokens(line.slice(eq + 1))]);
}

function valueTokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || (ch === '&' && text[i + 1] === '"')) {
      const qi = ch === '&' ? i + 1 : i;
      const end = readString(text, qi, '"');
      out.push({ kind: 'string', text: text.slice(i, end) });
      i = end;
      continue;
    }
    const rest = text.slice(i);
    const n = NUM_RE.exec(rest);
    if (n && (ch === '-' || /[0-9.]/.test(ch))) {
      out.push({ kind: 'number', text: n[0] });
      i += n[0].length;
      continue;
    }
    const id = IDENT_RE.exec(rest);
    if (id) {
      const w = id[0];
      out.push({
        kind: TRES_TYPES.has(w) ? 'type' : /^(true|false|null|True|False)$/.test(w) ? 'keyword' : text[i + w.length] === '=' ? 'key' : 'plain',
        text: w,
      });
      i += w.length;
      continue;
    }
    out.push({ kind: /[()[\],=]/.test(ch) ? 'punct' : 'plain', text: ch });
    i++;
  }
  return out;
}

function merge(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    const last = out[out.length - 1];
    if (last && last.kind === t.kind) last.text += t.text;
    else out.push({ ...t });
  }
  return out;
}

/** Tokenizes a whole file into lines of tokens. */
export function tokenizeLines(content: string, language: Lang): Token[][] {
  const lines = content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const state: TokenizeState = { inBlockComment: false, pyTriple: null };
  return lines.map((line, idx) => {
    if (!line) return [];
    switch (language) {
      case 'python':
        return pythonLine(line, state);
      case 'cpp':
      case 'csharp':
      case 'gdscript':
        return codeLine(line, language, state);
      case 'json':
        return jsonLine(line);
      case 'csv':
        return csvLine(line, idx === 0);
      case 'tres':
      case 'ini':
        return iniLike(line, language);
      default:
        return [{ kind: 'plain', text: line }];
    }
  });
}

export const TOKEN_CLASS: Record<TokenKind, string> = {
  plain: 'text-slate-300',
  keyword: 'text-violet-400',
  type: 'text-sky-300',
  string: 'text-emerald-300',
  number: 'text-amber-300',
  comment: 'text-forge-400 italic',
  macro: 'text-ember-400',
  func: 'text-yellow-200',
  key: 'text-sky-200',
  punct: 'text-slate-500',
  section: 'text-ember-300 font-semibold',
};
