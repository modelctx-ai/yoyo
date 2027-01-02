import assert from 'node:assert/strict';
import { describe, test } from 'vite-plus/test';

import { memoryRepos } from '../../runtime/testing.ts';
import {
  AnswerError,
  approvalAnnounceLine,
  approvalDetail,
  approvalNote,
  approvalQuestion,
  approvalRelayPrompt,
  approvalRow,
  decideApproval,
  mainReply,
  requestApproval,
  taskReply,
} from './approvals.ts';
import { QUESTION_TOOL, questionFields, questionOf, readAnswers, type Question } from './questions.ts';

const NOW = new Date(2027, 0, 2, 15, 0, 0);

const schema = {
  type: 'object',
  properties: {
    people: { type: 'integer', title: '人数', minimum: 1, maximum: 8 },
    day: { type: 'string', format: 'date', description: '哪天去' },
    window: { type: 'boolean', title: '靠窗', default: true },
    seat: { type: 'string', enum: ['in', 'out'], enumNames: ['室内', '露台'] },
    tags: {
      type: 'array',
      title: '忌口',
      items: {
        anyOf: [
          { const: 'nut', title: '坚果' },
          { const: 'milk', title: '奶' },
        ],
      },
      maxItems: 1,
    },
  },
  required: ['people'],
};

const question: Question = { ticket: 't1', server: 'shop', tool: 'book', message: '订位还差几项', schema };

const problem = (raw: unknown): string => {
  const read = readAnswers(schema, raw);
  return 'problem' in read ? read.problem : '';
};

describe('MCP 服务器要主人填的', () => {
  test('要填的项：类型、显示的名字、选项两种写法、缺省值、必填', () => {
    assert.deepEqual(
      questionFields(schema).map(({ key, label, kind, required }) => [key, label, kind, required]),
      [
        ['people', '人数', 'number', true],
        ['day', 'day', 'text', false],
        ['window', '靠窗', 'boolean', false],
        ['seat', 'seat', 'choice', false],
        ['tags', '忌口', 'choices', false],
      ],
    );
    const fields = questionFields(schema);
    assert.deepEqual([fields[1]?.format, fields[1]?.hint, fields[2]?.initial], ['date', '哪天去', true]);
    assert.deepEqual(fields[3]?.options, [
      { value: 'in', label: '室内' },
      { value: 'out', label: '露台' },
    ]);
    assert.deepEqual(fields[4]?.options?.[1], { value: 'milk', label: '奶' });
    assert.deepEqual(questionFields({ type: 'object' }), []);
  });

  test('填的换成要的类型：命令行给的都是文字，名字和选项写显示的也行；没写的用缺省值，写空就是不填', () => {
    assert.deepEqual(readAnswers(schema, { 人数: '2', seat: '露台', 忌口: '坚果' }), {
      content: { people: 2, window: true, seat: 'out', tags: ['nut'] },
    });
    assert.deepEqual(readAnswers(schema, { people: 2, window: '否', day: '', seat: '', tags: [] }), {
      content: { people: 2, window: false },
    });
  });

  test('填得不对：几处一起说', () => {
    assert.equal(problem({}), '「人数」要填');
    assert.equal(problem({ people: '两个' }), '「人数」要填数字');
    assert.equal(problem({ people: 1.5 }), '「人数」要填整数');
    assert.equal(
      problem({ people: 9, seat: '屋顶', tags: 'nut,milk', window: '也许', size: 1 }),
      '没有「size」这一项；「人数」要 1 到 8；「靠窗」要填是或否；「seat」要从这几个里选：室内、露台；「忌口」最多 1 个',
    );
  });

  test('填了算批准：填得不对不收、还等着；收下的答案记在参数里', () => {
    const repos = memoryRepos({ now: () => NOW });
    const input = { tool: QUESTION_TOOL, summary: 'shop 要你补：订位还差几项', input: question, task: null };
    const { id } = requestApproval(repos, input, NOW);
    assert.throws(
      () => decideApproval(repos, id, 'approved', NOW, 'cli'),
      (error) => error instanceof AnswerError && error.message === '还没交给 shop：「人数」要填',
    );
    assert.equal(repos.approvals.get(id)?.state, 'pending');
    const decided = decideApproval(repos, id, 'approved', NOW, 'cli', { people: '2' });
    assert.deepEqual(questionOf(decided)?.answers, { people: 2, window: true });
    assert.throws(() => decideApproval(repos, id, 'approved', NOW, 'cli', { people: '3' }), /已经「填了」，不能再改/);
    assert.deepEqual(questionOf(repos.approvals.get(id)!)?.answers, { people: 2, window: true });
  });

  test('给人和给模型看的话：说的是填，不是批准；参数里的编号和结构不摊出来', () => {
    const repos = memoryRepos({ now: () => NOW });
    const made = requestApproval(
      repos,
      { tool: QUESTION_TOOL, summary: 'shop 要你补：订位还差几项', input: question, task: 3 },
      NOW,
    );
    assert.match(approvalRow(made), /^#1\t等你填\t/);
    const detail = approvalDetail({ ...made, input: JSON.stringify({ ...question, answers: { people: 2 } }) });
    assert.match(detail, /shop 做 book 时问：订位还差几项/);
    assert.match(detail, /人数（people，数字，必填）/);
    assert.match(detail, /填了：\npeople：2/);
    assert.doesNotMatch(detail, /t1|properties/);
    assert.match(mainReply(made), /在「待批准」里）；填了会接着做/);
    assert.match(taskReply(made), /子任务 #3 进入等回答，主人填了会接着做/);
    assert.match(approvalQuestion([made]), /^做到一半要你补几项/);
    const done = { ...made, state: 'approved', result: '订好了' } as const;
    assert.equal(
      approvalNote(done),
      '批准请求 #1「shop 要你补：订位还差几项」：主人填了，已经交过去。\n结果：\n订好了',
    );
    assert.match(approvalNote({ ...made, state: 'expired', note: '等了 24 小时没填' }), /没填，没有做成。$/);
    assert.match(approvalRelayPrompt(done), /主人把要填的填了，已经接着做/);
    assert.match(approvalRelayPrompt({ ...made, state: 'denied' }), /主人不想填/);
    assert.match(approvalAnnounceLine(done, NOW).text, /你填的交过去了/);
  });
});
