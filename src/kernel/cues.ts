/**
 * 模型写在回复里的语音情绪标记：方括号里的英文，例如 `[empathetic]`、`[slightly worried]`、`[laughing]`、`[break]`。
 * Fish Audio 的 S2、S3 照着念，主人看到的字里不留。
 */

/** 一个标记：英文单词，除首字母外都是小写，所以 `[TODO]`、`[1]`、`[x]`、`[周报]` 不算；后面跟着 `(` 的是链接，也不算。 */
const CUE = String.raw`\[[A-Za-z][a-z]+(?:[ ,'-]+[a-z]+)*\](?!\()`;
/** 代码原样留着，或者挨着的几个标记连同两边的空格。 */
const CODE_OR_CUES = new RegExp(
  String.raw`(\`\`\`[\s\S]*?\`\`\`|\`[^\`\n]*\`)|[ \t]*${CUE}(?:[ \t]*${CUE})*[ \t]*`,
  'g',
);
/** 单独占一行的标记。 */
const CUE_LINE = new RegExp(String.raw`^[ \t]*(${CUE}(?:[ \t]*${CUE})*)[ \t]*\n+`, 'gm');

export interface Cued {
  /** 给人看的字。 */
  readonly text: string;
  /** 带标记的，拿去合成；模型没写标记就没有。 */
  readonly spoken?: string;
}

export function splitCues(raw: string): Cued {
  const spoken = raw.replace(CUE_LINE, '$1 ').trim();
  const text = spoken
    .replace(CODE_OR_CUES, (match: string, code: string | undefined, at: number) => {
      if (code !== undefined) return code;
      // 英文单词中间的标记拿掉以后留一个空格，别把两个词粘上
      const before = spoken[at - 1] ?? '';
      const after = spoken[at + match.length] ?? '';
      return /[\w.,!?;:]/.test(before) && /\w/.test(after) ? ' ' : '';
    })
    .trim();
  return text === spoken ? { text } : { text, spoken };
}
