import { describe, expect, it } from 'vitest';
import { answerToLetters, csvToEntries, parseQuestionFile, questionsOf } from '../src/domain/questionFile';

/** 与「题库模板.json」同构的最小样本。 */
function template(entries: unknown[]): unknown {
  return { _说明: ['说明会被忽略'], _字段: {}, 题目: entries };
}

const SINGLE = {
  题干: '下列关于物质的量的说法正确的是（　）',
  题型: '单选题',
  模块: '高一化学-物质的量',
  难度: '简单',
  总解析: '物质的量表示粒子集合体。',
  选项: [
    { 内容: '物质的量表示一定数目粒子的集合体', 解析: '正确。' },
    { 内容: '物质的量就是物质的质量', 解析: '错误。' },
    { 内容: '物质的量的单位是克', 解析: '错误。' },
    { 内容: '1 mol 任何物质都含 6.02×10²³ 个原子', 解析: '错误。' },
  ],
  答案: 'A',
};

const MULTI = { ...SINGLE, 题型: '多选题', 答案: 'ACD' };

describe('题库文件解析', () => {
  it('认得 { 题目: [...] } 与中文键，字母答案落成选项 id', () => {
    const result = parseQuestionFile(template([SINGLE]));
    expect(result.received).toBe(1);
    expect(result.issues).toEqual([]);
    const [item] = result.items;
    expect(item?.qtype).toBe('单选题');
    expect(item?.module).toBe('高一化学-物质的量');
    expect(item?.explanation).toBe('物质的量表示粒子集合体。');
    expect(item?.options[0]).toEqual({ description: '物质的量表示一定数目粒子的集合体', explanation: '正确。' });
    expect(item?.answer).toEqual(['1']);
  });

  it('题干重复只提示不丢弃（去重交给 onDuplicate）', () => {
    const result = parseQuestionFile(template([SINGLE, { ...SINGLE, 模块: '另一个模块' }]));
    expect(result.items).toHaveLength(2);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.fatal).toBe(false);
    expect(result.issues[0]?.message).toContain('相同');
  });

  it('多选支持字母串、字母数组、1 起算序号与选项原文', () => {
    const answers = ['ACD', ['A', 'C', 'D'], [1, 3, 4], '物质的量表示一定数目粒子的集合体,物质的量的单位是克,1 mol 任何物质都含 6.02×10²³ 个原子'];
    for (const 答案 of answers) {
      const result = parseQuestionFile(template([{ ...MULTI, 答案 }]));
      expect(result.items[0]?.answer).toEqual(['1', '3', '4']);
    }
  });

  it('判断题可以省略选项，答案写正确/错误/对/TRUE/A', () => {
    const truthy = parseQuestionFile(template([{ 题干: '判断题一', 题型: '判断题', 答案: '正确' }]));
    expect(truthy.items[0]?.options.map((option) => option.description)).toEqual(['正确', '错误']);
    expect(truthy.items[0]?.answer).toEqual(['1']);

    const falsy = parseQuestionFile(template([{ 题干: '判断题二', 题型: '判断题', 答案: '错误' }]));
    expect(falsy.items[0]?.answer).toEqual(['2']);

    const english = parseQuestionFile(template([{ 题干: '判断题三', 题型: '判断题', 答案: 'TRUE' }]));
    expect(english.items[0]?.answer).toEqual(['1']);
  });

  it('填空题保留答案文本', () => {
    const result = parseQuestionFile(template([{ 题干: '最先提出马克思主义中国化的是（　）。', 题型: '填空题', 答案: '毛泽东' }]));
    const [item] = result.items;
    expect(item?.options).toEqual([]);
    expect(item?.answer).toEqual(['毛泽东']);
  });

  it('单个字符串答案不再抛异常', () => {
    const result = parseQuestionFile(template([{ ...SINGLE, 答案: 'B' }]));
    expect(result.items[0]?.answer).toEqual(['2']);
  });

  it('越界与无法识别的答案被丢弃并给出原因', () => {
    const outOfRange = parseQuestionFile(template([{ ...SINGLE, 答案: 'G' }]));
    expect(outOfRange.items).toHaveLength(0);
    expect(outOfRange.issues[0]?.message).toContain('超出选项范围');

    const unknown = parseQuestionFile(template([{ ...SINGLE, 答案: '不存在的选项' }]));
    expect(unknown.items).toHaveLength(0);
    expect(unknown.issues[0]?.message).toContain('无法识别');
  });

  it('单选题多个答案被拒绝，缺题干/缺选项被跳过', () => {
    expect(parseQuestionFile(template([{ ...SINGLE, 答案: 'AB' }])).items).toHaveLength(0);
    expect(parseQuestionFile(template([{ ...SINGLE, 题干: '  ' }])).issues[0]?.field).toBe('题干');
    const oneOption = parseQuestionFile(template([{ ...SINGLE, 选项: [{ 内容: '只有一个' }], 答案: 'A' }]));
    expect(oneOption.items).toHaveLength(0);
    expect(oneOption.issues[0]?.message).toContain('至少需要两个选项');
  });

  it('兼容旧的英文键与 options/answer 数组', () => {
    const result = parseQuestionFile([
      {
        stem: 'English keys',
        qtype: '单选题',
        options: [{ description: '甲', explanation: '' }, { description: '乙', explanation: '' }],
        answer: ['2'],
      },
    ]);
    expect(result.items[0]?.answer).toEqual(['2']);
    expect(result.items[0]?.module).toBe('未分组');
    expect(result.items[0]?.difficulty).toBe('无');
  });

  it('顶层没有题目数组时给出文件级错误', () => {
    const result = parseQuestionFile({ foo: [] });
    expect(result.items).toHaveLength(0);
    expect(result.issues[0]?.index).toBe(0);
    expect(questionsOf('nope').error).toBeTruthy();
  });
});

describe('CSV 与导出回写', () => {
  it('按表头取列，答案字母与选项列都正确落位', () => {
    const csv = [
      '题干,题型,模块,难度,答案,A,B,C,D,E,F,G,H,总解析',
      '化学反应的实质是（　）,单选题,基本机理,简单,A,旧键断裂与新键形成,只有旧键断裂,只有新键形成,元素种类改变,,,,,旧键断裂、新键形成',
    ].join('\n');
    const { entries, error } = csvToEntries(csv);
    expect(error).toBeUndefined();
    const result = parseQuestionFile(entries);
    expect(result.issues).toEqual([]);
    const [item] = result.items;
    expect(item?.stem).toBe('化学反应的实质是（　）');
    expect(item?.module).toBe('基本机理');
    expect(item?.options).toHaveLength(4);
    expect(item?.answer).toEqual(['1']);
    expect(item?.explanation).toBe('旧键断裂、新键形成');
  });

  it('旧列顺序（题号,题干,答案,题型,A..E,难度,模块,解析）也能读', () => {
    const csv = ['题号,题干,答案,题型,A,B,C,D,E,难度,模块,解析', ',老格式题,ACD,多选题,甲,乙,丙,丁,,中等,老模块,老解析'].join('\n');
    const result = parseQuestionFile(csvToEntries(csv).entries);
    const [item] = result.items;
    expect(item?.stem).toBe('老格式题');
    expect(item?.qtype).toBe('多选题');
    expect(item?.answer).toEqual(['1', '3', '4']);
    expect(item?.difficulty).toBe('中等');
  });

  it('导出时把选项 id 还原成字母 / 正确错误 / 填空文本', () => {
    const options = ['1', '2', '3', '4'].map((id) => ({ id, description: id }));
    expect(answerToLetters('多选题', options, ['1', '3', '4'])).toBe('ACD');
    expect(answerToLetters('单选题', options, ['2'])).toBe('B');
    expect(answerToLetters('判断题', options.slice(0, 2), ['2'])).toBe('错误');
    expect(answerToLetters('填空题', [], ['毛泽东'])).toBe('毛泽东');
  });
});

describe('导入时的题面富文本自检', () => {
  const OPTIONS = [
    { 内容: '正确项', 解析: '对的。' },
    { 内容: '错误项', 解析: '错的。' },
  ];

  it('图片 token 写错时给非致命提醒，题目照常导入', () => {
    const result = parseQuestionFile(
      template([{ ...SINGLE, 题干: '[!image:http://cdn.example.com/a.webp] 如上图', 选项: OPTIONS, 答案: 'A' }]),
    );
    expect(result.items).toHaveLength(1);
    const issue = result.issues.find((item) => item.field === '题干');
    expect(issue?.index).toBe(1);
    expect(issue?.fatal).toBe(false);
    expect(issue?.message).toContain('图片 token');
  });

  it('选项与总解析里的公式问题定位到具体字段', () => {
    const result = parseQuestionFile(
      template([
        {
          ...SINGLE,
          总解析: '由 $x_{1$ 可知',
          选项: [{ 内容: '$\\left( a$', 解析: '' }, OPTIONS[1]],
          答案: 'A',
        },
      ]),
    );
    const fields = result.issues.map((item) => item.field);
    expect(fields).toContain('解析');
    expect(fields).toContain('选项 A');
    expect(result.issues.every((item) => !item.fatal)).toBe(true);
  });

  it('写法正确的富文本一条提醒都没有', () => {
    const result = parseQuestionFile(
      template([
        {
          ...SINGLE,
          题干: '如图 [!image:https://cdn.example.com/a.webp|示意图]',
          总解析: '结果是 $a^2+b^2=c^2$。',
          选项: OPTIONS,
          答案: 'A',
        },
      ]),
    );
    expect(result.issues).toEqual([]);
  });
});
