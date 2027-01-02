/**
 * MCP 服务器在一次调用中途要主人填的东西（elicitation）：和要批准的事记在同一张表里，工具名是 `mcp_question`，
 * 填了算批准，不填算拒绝。这里是不碰连接的那部分：要填哪些项、填得对不对、摊开给人看。
 * 要填什么是服务器写的一层 JSON Schema：每项是文字、数字、是不是，或者从几个里选。
 */
import type { JsonObject, JsonValue } from '@modelctx-ai/ctx';

import type { Approval } from '../../kernel/types.ts';

export const QUESTION_TOOL = 'mcp_question';

/** 记在批准请求的 `input` 里的。 */
export interface Question {
  /** 哪次调用的哪个问题，只在记下它的那个进程里认得。 */
  readonly ticket: string;
  readonly server: string;
  readonly tool: string;
  /** 服务器写给主人看的话。 */
  readonly message: string;
  readonly schema: JsonObject;
  /** 主人填的，填了才有。 */
  readonly answers?: JsonObject;
}

export interface QuestionField {
  readonly key: string;
  readonly label: string;
  readonly hint: string;
  readonly kind: 'text' | 'number' | 'boolean' | 'choice' | 'choices';
  readonly required: boolean;
  /** 文字的格式（`date`、`email`、`uri`……），服务器写了才有。 */
  readonly format?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** 服务器给的缺省值。 */
  readonly initial?: JsonValue;
}

type Fields = Readonly<Record<string, unknown>>;

function record(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export function isQuestion(approval: Pick<Approval, 'tool'>): boolean {
  return approval.tool === QUESTION_TOOL;
}

export function questionOf(approval: Pick<Approval, 'tool' | 'input'>): Question | null {
  return isQuestion(approval) ? (JSON.parse(approval.input) as Question) : null;
}

/** 枚举的两种写法：`enum`（可以带 `enumNames`），或者 `oneOf`、`anyOf` 里一个个 `const` 加 `title`。 */
function optionsOf(spec: Fields): { value: string; label: string }[] | undefined {
  const titled = spec['oneOf'] ?? spec['anyOf'];
  if (Array.isArray(titled)) {
    return titled.map(record).map((item) => {
      const value = String(item['const']);
      return { value, label: textOf(item['title']) || value };
    });
  }
  if (!Array.isArray(spec['enum'])) return undefined;
  const names: unknown[] = Array.isArray(spec['enumNames']) ? spec['enumNames'] : [];
  return spec['enum'].map((value, i) => ({ value: String(value), label: textOf(names[i]) || String(value) }));
}

/** 要填的项，按服务器写的顺序。认不出类型的当文字。 */
export function questionFields(schema: JsonObject): QuestionField[] {
  const required: unknown[] = Array.isArray(schema['required']) ? schema['required'] : [];
  return Object.entries(record(schema['properties'])).map(([key, raw]) => {
    const spec = record(raw);
    const many = spec['type'] === 'array';
    const options = optionsOf(many ? record(spec['items']) : spec);
    const kind = options
      ? many
        ? 'choices'
        : 'choice'
      : spec['type'] === 'boolean'
        ? 'boolean'
        : spec['type'] === 'number' || spec['type'] === 'integer'
          ? 'number'
          : 'text';
    const format = textOf(spec['format']);
    return {
      key,
      label: textOf(spec['title']) || key,
      hint: textOf(spec['description']),
      kind,
      required: required.includes(key),
      ...(format ? { format } : {}),
      ...(options ? { options } : {}),
      ...(spec['default'] !== undefined ? { initial: spec['default'] as JsonValue } : {}),
    };
  });
}

const YES = new Set(['true', '是', '要', 'yes', 'y', '1']);
const NO = new Set(['false', '否', '不', '不要', 'no', 'n', '0']);

const bound = (spec: Fields, key: string): number | undefined => {
  const value = spec[key];
  return typeof value === 'number' ? value : undefined;
};

/** 一项的值查一遍、换成要的类型；不对回一句话。 */
function readValue(field: QuestionField, spec: Fields, raw: unknown): { value: JsonValue } | { problem: string } {
  const name = `「${field.label}」`;
  const pick = (item: unknown): string | undefined =>
    field.options?.find((option) => option.value === item || option.label === item)?.value;
  const within = (size: number, min: string, max: string): boolean =>
    size >= (bound(spec, min) ?? -Infinity) && size <= (bound(spec, max) ?? Infinity);
  const count = (min: string, max: string, unit: string): string => {
    const [low, high] = [bound(spec, min), bound(spec, max)];
    if (low !== undefined && high !== undefined) return `要 ${low} 到 ${high} ${unit}`;
    return low !== undefined ? `至少 ${low} ${unit}` : `最多 ${high} ${unit}`;
  };
  switch (field.kind) {
    case 'number': {
      const value = typeof raw === 'number' ? raw : Number(textOf(raw).trim() || NaN);
      if (!Number.isFinite(value)) return { problem: `${name}要填数字` };
      if (spec['type'] === 'integer' && !Number.isInteger(value)) return { problem: `${name}要填整数` };
      if (!within(value, 'minimum', 'maximum')) return { problem: `${name}${count('minimum', 'maximum', '').trim()}` };
      return { value };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { value: raw };
      const word = textOf(raw).trim().toLowerCase();
      if (YES.has(word)) return { value: true };
      return NO.has(word) ? { value: false } : { problem: `${name}要填是或否` };
    }
    case 'choice': {
      const value = pick(raw);
      const all = (field.options ?? []).map((option) => option.label).join('、');
      return value === undefined ? { problem: `${name}要从这几个里选：${all}` } : { value };
    }
    case 'choices': {
      const items = Array.isArray(raw)
        ? raw
        : textOf(raw)
            .split(/[,，、]/)
            .map((item) => item.trim())
            .filter(Boolean);
      const values = items.map(pick).filter((item) => item !== undefined);
      const all = (field.options ?? []).map((option) => option.label).join('、');
      if (values.length !== items.length) return { problem: `${name}要从这几个里选：${all}` };
      if (!within(values.length, 'minItems', 'maxItems'))
        return { problem: `${name}${count('minItems', 'maxItems', '个')}` };
      return { value: values };
    }
    default: {
      const value = typeof raw === 'string' ? raw : JSON.stringify(raw);
      if (!within(value.length, 'minLength', 'maxLength')) {
        return { problem: `${name}${count('minLength', 'maxLength', '个字')}` };
      }
      return { value };
    }
  }
}

/** 空着的：没给、空字符串、一个没选。 */
const blank = (value: unknown): boolean =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * 主人填的查一遍：键写原名或显示的名字都行，命令行给的都是文字，照类型换。没写的用服务器给的缺省值，写了空的就是不填；
 * 必填的空着不收。收不了回一句话，几处不对一起说。
 */
export function readAnswers(schema: JsonObject, raw: unknown): { content: JsonObject } | { problem: string } {
  const fields = questionFields(schema);
  const given = record(raw);
  const specs = record(schema['properties']);
  const problems: string[] = [];
  const unknown = Object.keys(given).filter((key) => !fields.some((field) => field.key === key || field.label === key));
  if (unknown.length > 0) problems.push(`没有「${unknown.join('、')}」这一项`);
  const content: Record<string, JsonValue> = {};
  for (const field of fields) {
    const written = Object.hasOwn(given, field.key) ? given[field.key] : given[field.label];
    const value = written === undefined ? field.initial : written;
    if (blank(value)) {
      if (field.required) problems.push(`「${field.label}」要填`);
      continue;
    }
    const read = readValue(field, record(specs[field.key]), value);
    if ('problem' in read) problems.push(read.problem);
    else content[field.key] = read.value;
  }
  return problems.length > 0 ? { problem: problems.join('；') } : { content };
}

/** 一项怎么填，一行：`人数（people，数字，必填）：说明`。 */
function fieldLine(field: QuestionField): string {
  const kinds = { text: '文字', number: '数字', boolean: '是或否', choice: '选一个', choices: '能选几个' };
  const about = [
    ...(field.label === field.key ? [] : [field.key]),
    kinds[field.kind],
    ...(field.required ? ['必填'] : []),
    ...(field.initial !== undefined ? [`缺省 ${JSON.stringify(field.initial)}`] : []),
  ];
  const options = field.options ? `：${field.options.map((option) => option.label).join('、')}` : '';
  return `${field.label}（${about.join('，')}）${options}${field.hint ? `。${field.hint}` : ''}`;
}

/** 命令行看一条问题：谁要的、要填什么、填了什么。 */
export function questionLines(question: Question): string[] {
  const lines = [`${question.server} 做 ${question.tool} 时问：${question.message}`];
  const fields = questionFields(question.schema);
  if (fields.length > 0) lines.push('', '要填：', ...fields.map(fieldLine));
  if (question.answers) {
    lines.push(
      '',
      '填了：',
      ...Object.entries(question.answers).map(([key, value]) => `${key}：${textOf(value) || JSON.stringify(value)}`),
    );
  }
  return lines;
}
