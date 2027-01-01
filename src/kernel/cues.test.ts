import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import { splitCues } from './cues.ts';

describe('splitCues', () => {
  test('拿掉标记，中文挨着、英文留一个空格', () => {
    assert.equal(splitCues('[happy] 好呀。 [break] [soft tone] 歇会儿').text, '好呀。歇会儿');
    assert.equal(splitCues('Hi [chuckling] there').text, 'Hi there');
    assert.equal(splitCues('这件事[emphasis]很重要[sighing]').text, '这件事很重要');
  });

  test('没有标记就没有 spoken', () => {
    assert.deepEqual(splitCues(' 好呀 '), { text: '好呀' });
  });

  test('不是标记的方括号留着：链接、代码、清单、编号、中文', () => {
    const raw = '[docs](https://x.y) `[happy]` - [x] 做完 [1] [TODO] [周报]\n```\na[index]\n```';
    assert.deepEqual(splitCues(raw), { text: raw });
  });
});
